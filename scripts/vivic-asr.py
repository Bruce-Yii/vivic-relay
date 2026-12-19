"""Vivic local ASR protocol. Paraformer partials, English Whisper finals."""
import asyncio
import os
import json
import re
import sys
from time import perf_counter
from pathlib import Path
# Do not busy-wait for decoder workers while the meeting desk is streaming.
os.environ.setdefault("OMP_WAIT_POLICY", "PASSIVE")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np
import websockets
from faster_whisper import WhisperModel
from faster_whisper.vad import get_speech_timestamps, VadOptions
from overlap_stop import overlap_stop, affirmative_kind, possible_mixture, late_mixture, isolated_ack
from short_turn import bounded_turn, buffered_onset, decode_turn, trim_unconfirmed, TurnPreview

root = Path(__file__).resolve().parents[1] / "work"
revision = "vivic-live" if os.getenv("RELAY_VIVIC_BASELINE") == "1" else "ae2f295f2"
sys.path.insert(0, str(root / "vivic-live" / revision / "local"))
from asr_server import build

threads = max(1, min(3, int(os.getenv("RELAY_ASR_THREADS", "3"))))
model = build(str(root / "sherpa-onnx-streaming-paraformer-bilingual-zh-en"), threads, 450)


def load_finalizer(name):
    return WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=threads,
                        download_root=str(root / "relay-hf"), local_files_only=True)


finalizer = load_finalizer("base.en")
short_model = None
if os.getenv("RELAY_SHORT_ASR", "1") == "1":
    try:
        short_model = load_finalizer("tiny.en")
    except (OSError, RuntimeError, ValueError):
        print("Optional tiny.en unavailable. Using base.en.", file=sys.stderr)


def transcribe(decoder, audio):
    segments, _ = decoder.transcribe(audio, language="en", beam_size=1 if threads == 1 else 5,
                                      condition_on_previous_text=False, temperature=0)
    return " ".join(s.text.strip() for s in segments).strip()


def decode(audio):
    if threads==1:
        fast = bounded_turn(audio, transcribe, finalizer, short_model)
        if fast:
            return fast
    return decode_turn(audio, transcribe, finalizer, short_model if threads==1 else None)


def english_ack(samples):
    # This probe can only request acoustic review. It never supplies the
    # transcript, releases a hold or sends a command to Jira.
    try:
        segments,_=short_model.transcribe(samples,language='en',beam_size=1,
                                          condition_on_previous_text=False,temperature=0)
        text=' '.join(s.text.strip() for s in segments).strip()
        return bool(re.fullmatch(r'(?:yes|yeah)[,.!?]*',text,re.I))
    except (RuntimeError,ValueError):
        return False


def early_stop(samples):
    # Only explicit playback controls can be emitted by this short lookahead.
    # Padding ends this independent probe, never the main recognizer.
    probe = model.create_stream()
    probe.accept_waveform(16000, np.concatenate((samples, np.zeros(9600, dtype=np.float32))))
    probe.input_finished()
    while model.is_ready(probe):
        model.decode_stream(probe)
    word = model.get_result(probe).strip().lower()
    return word


async def probe_stop(ws, samples, key, current):
    # A second decoder can hear a short overlapping "yes, stop" that
    # Paraformer misses. Never finalize a turn or touch Jira from this probe.
    words = await asyncio.to_thread(decode, samples)
    if current() == key and re.fullmatch(r"(?:(?:yes|yeah|ok|okay)[,.!]?\s+)?stop(?:[,.!]?\s+(?:yes|yeah))?[.!]?", words, re.I):
        await ws.send(json.dumps(dict(key=str(key), text="stop", definite=False)))


async def session(ws):
    preview = TurnPreview(decode)
    try:
        await recognize(ws, preview)
    finally:
        preview.discard()


async def recognize(ws, preview):
    stream = model.create_stream()
    pcm = bytearray()
    previous = ""
    seq = total = checked = 0
    vad_cost = vad_calls = 0
    onset = None
    recover_tail = False
    probed = False
    fallback = None
    # A speculative Whisper pass shares the same worker as final decoding.
    # Skip it when the preceding final cost more than the lookahead window.
    probe_budget = threads > 1
    control = ""
    checked_ack = detected_ack = False
    ack_word = ""
    ack_reviewed = ack_released = False
    english=None
    async for msg in ws:
        if not isinstance(msg, bytes):
            if msg != "EOS":
                continue
            # The sender already padded the tail. A WebSocket pong confirms
            # that all preceding recognition messages reached its event loop.
            pong = await ws.ping()
            await pong
            print("asr drained", flush=True)
            msg = bytes(32000)
        pcm.extend(msg)
        total += len(msg)
        frame = np.frombuffer(msg, "<i2").astype(np.float32) / 32768
        if recover_tail:
            # Include the first incoming frame so it can corroborate a
            # speaker whose first frame was already buffered by VAD.
            if len(msg)==640:
                onset = buffered_onset(pcm, total)
            recover_tail = False
        if onset is None and len(frame) and np.mean(frame * frame) > 0.0001:
            onset = total - len(msg)
        if threads>1 and short_model is not None and onset is not None and not detected_ack and not control:
            age=(total-onset)//32
            if age==480 and not ack_word and english is None:
                prefix=np.frombuffer(pcm[-480*32:],'<i2').astype(np.float32)/32768
                if possible_mixture(prefix):
                    samples=np.frombuffer(pcm[-600*32:],'<i2').astype(np.float32)/32768
                    english=asyncio.create_task(asyncio.to_thread(english_ack,samples))
            if english is not None and english.done() and 800<=age<=1100:
                if english.result():
                    end=onset+800*32-(total-len(pcm))
                    sample=np.frombuffer(pcm[max(0,end-920*32):end],'<i2').astype(np.float32)/32768
                    if late_mixture(sample):
                        detected_ack=True
                        print('overlap-stop',total//32,onset//32,flush=True)
                english=None
        # On a constrained CPU leave partials to the main streaming decoder
        # and the dedicated keyword worker instead of decoding each onset twice.
        if threads > 1 and not probed and onset is not None and total-onset >= 640*32:
            probed = True
            offset = max(0, onset - 120*32 - (total-len(pcm)))
            first = np.frombuffer(pcm[offset:], "<i2").astype(np.float32)/32768
            word = early_stop(first)
            control = word if word in {"wait", "stop", "pause", "hold on"} else ""
            if word in {"yes","yeah"}:
                ack_word=word
                detected_ack=await asyncio.to_thread(overlap_stop,word,first)
                if detected_ack:print("overlap-stop",total//32,onset//32,flush=True)
            if control:
                await ws.send(json.dumps(dict(key=str(seq), text=control, definite=False)))
        if probe_budget and onset is not None and not detected_ack and not control and not ack_word and fallback is None and total-onset >= 800*32:
            offset = max(0, onset - 120*32 - (total-len(pcm)))
            samples = np.frombuffer(pcm[offset:], "<i2").astype(np.float32)/32768
            if len(samples)>=11200 and np.mean(samples[-960:]**2)<0.0001:
                fallback = asyncio.create_task(probe_stop(ws, samples, seq, lambda: seq))
            elif total-onset >= 1100*32:
                control = "skip"
        stream.accept_waveform(16000, frame)
        while model.is_ready(stream):
            model.decode_stream(stream)
        partial = model.get_result(stream).strip()
        if partial and partial != previous:
            await ws.send(json.dumps(dict(key=str(seq), text=partial, definite=False)))
            previous = partial
        if re.fullmatch(r'(?:yes|yeah)[,.!?]*',partial,re.I):
            ack_word=partial
        if (ack_word and not ack_released and not detected_ack and not control and
                onset is not None and 640*32<=total-onset<=800*32 and
                (not partial or re.fullmatch(r'(?:yes|yeah)[,.!?]*',partial,re.I))):
            a=np.frombuffer(pcm[-(total-onset):],'<i2').astype(np.float32)/32768
            if isolated_ack(a):
                ack_released=True
                print('quiet-ack',total//32,onset//32,flush=True)
        # The original decoder still owns the final transcript. A quiet,
        # isolated acknowledgment can release only the desk's temporary hold.
        if (not ack_reviewed and not detected_ack and not control and
                onset is not None and 800*32<=total-onset<=1200*32 and
                np.mean(np.frombuffer(pcm[-3840:],'<i2').astype(np.float32)**2)<380**2):
            ack_reviewed=True
            offset=max(0,onset-120*32-(total-len(pcm)))
            sample=np.frombuffer(pcm[offset:],'<i2').astype(np.float32)/32768
            kind=affirmative_kind(sample)
            # The first 640 ms can cut the word short. Check the complete
            # short phrase once if the onset model recognizes an affirmative.
            if not ack_word and kind and threads>1 and not partial:
                word=early_stop(sample)
                if word in {'yes','yeah'}:ack_word=word
            if ack_word and kind=='mixed' and await asyncio.to_thread(overlap_stop,ack_word,sample):
                detected_ack=True
                print('overlap-stop',total//32,onset//32,flush=True)
            elif not ack_released and ack_word and kind=='solo' and (not partial or re.fullmatch(r'(?:yes|yeah)[,.!?]*',partial,re.I)):
                ack_released=True
                print('quiet-ack',total//32,onset//32,flush=True)
        if not detected_ack and not checked_ack and onset is not None and total-onset>=1000*32 and ack_word:
            checked_ack=True
            offset=max(0,onset-160*32-(total-len(pcm)))
            sample=np.frombuffer(pcm[offset:],"<i2").astype(np.float32)/32768
            detected_ack=await asyncio.to_thread(overlap_stop,ack_word,sample)
            if detected_ack:print('overlap-stop',total//32,onset//32,flush=True)
            elif (not ack_released and not control and
                  re.fullmatch(r'(?:yes|yeah)[,.!?]*',partial,re.I) and
                  np.mean(sample[-3200:]**2)<.0001 and
                  affirmative_kind(sample)!='mixed'):
                # The live partial still says Yes after a full second.
                # No overlap evidence, no control and 200 ms of quiet.
                # This releases only a soft pause, never the transcript.
                ack_released=True
                print('quiet-ack',total//32,onset//32,flush=True)
        if total - checked < 5120:
            continue
        checked = total
        audio = np.frombuffer(pcm, "<i2").astype(np.float32) / 32768
        scan = perf_counter()
        spans = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=450, speech_pad_ms=240))
        vad_cost += perf_counter() - scan
        vad_calls += 1
        if not spans:
            if trim_unconfirmed(len(pcm), total, onset):
                preview.discard()
                pcm = pcm[-16000:]
                onset, probed = None, False
                if english:english.cancel()
                english=None
                if fallback:
                    fallback.cancel()
                fallback, control = None, ""
                checked_ack = detected_ack = False
                ack_word = ""
                ack_reviewed = ack_released = False
            continue
        span = spans[0]
        end = span["end"]
        open_span = end + 3200 > len(audio)
        if open_span:
            if len(audio) < 16000 * 20:
                # Start computing during the last part of the silence guard.
                # A continuation can still move either boundary. Do not send
                # partial text, controls or Jira actions from this prediction.
                if (threads > 1 and preview.pending is None and
                        (fallback is None or fallback.done()) and
                        6400 <= len(audio)-span["start"] <= 32000 and
                        np.mean(audio[-3200:]**2) < .0001):
                    scan = perf_counter()
                    early = get_speech_timestamps(audio, VadOptions(
                        min_silence_duration_ms=240, speech_pad_ms=240))
                    vad_calls += 1
                    vad_cost += perf_counter() - scan
                    if (len(early)==1 and early[0]["start"]==span["start"]
                            and early[0]["end"] < len(audio)):
                        preview.start(audio[span["start"]:early[0]["end"]])
                continue
            # Continuous speech: split at a quiet 20 ms boundary in the last
            # second. Preserve the rest, including the next speaker's onset.
            frames = audio[-16000:].reshape(-1, 320)
            end = len(audio) - 16000 + (int(np.argmin(np.mean(frames ** 2, axis=1))) + 1) * 320
        base = (total - len(pcm)) // 32
        before = perf_counter()
        text, cost, reused = await preview.finish(audio[span["start"]:end])
        decoded = perf_counter()
        probe_budget = threads > 1 and cost < .45
        if not detected_ack and overlap_stop(text,audio[span["start"]:end+2400]):
            print('overlap-stop',total//32,base + span["start"]//16,flush=True)
        if os.environ.get("RELAY_ASR_PROFILE") == "1":
            print("ASR profile", seq, "vad calls", vad_calls, "vad ms", round(vad_cost*1000),
                  "decode ms", round(cost*1000), "wait ms", round((decoded-before)*1000), "reused", reused,
                  "overlap ms", round((perf_counter()-decoded)*1000), file=sys.stderr, flush=True)
        vad_cost = vad_calls = 0
        if text:
            await ws.send(json.dumps(dict(key=str(seq), text=text, definite=True,
                                           start_ms=base + span["start"]//16, end_ms=base + end//16)))
        pcm = pcm[end * 2:]
        stream = model.create_stream()
        # VAD may already have consumed the onset of the next speaker.
        # Preserve the buffered tail for both streaming and final recognition.
        stream.accept_waveform(16000, np.frombuffer(pcm, "<i2").astype(np.float32) / 32768)
        previous = ""
        checked_ack = detected_ack = False
        ack_word = ""
        ack_reviewed = ack_released = False
        if fallback:
            fallback.cancel()
        fallback, control = None, ""
        if english:english.cancel()
        english=None
        # Only a completed VAD boundary starts a new short-turn clock.
        # A forced cut in a long monologue is not a speaker change.
        onset = None
        recover_tail = not open_span
        probed = False
        seq += 1


async def main():
    async with websockets.serve(session, "127.0.0.1", 0, origins=[None], max_size=32768) as server:
        print("asr ready on ws://127.0.0.1:" + str(server.sockets[0].getsockname()[1]), flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
