"""Bound the optional low-CPU decoder to short conversational turns."""
import asyncio
import re
from time import perf_counter
import numpy as np


def buffered_onset(pcm, total):
    """Recover a new speaker in the PCM16 tail of a completed VAD turn.

    Return a byte position on the original 20 ms input clock. A VAD cut
    may split a frame. Do not include any samples owned by the prior turn.
    """
    frame_bytes = 640
    first = total - len(pcm)
    start = (-first) % frame_bytes
    count = (len(pcm) - start) // frame_bytes
    if count <= 0:
        return None
    frames = np.frombuffer(pcm, '<i2', count=count*320, offset=start).reshape(count,320)
    samples = frames.astype(np.float32) / 32768
    # Require 60 ms of separation and two voiced frames. Ignore residual
    # sound at the cut and isolated clicks in an otherwise quiet tail.
    hot = np.mean(samples * samples, axis=1) > .0001
    hits = np.flatnonzero(~hot[:-4] & ~hot[1:-3] & ~hot[2:-2] & hot[3:-1] & hot[4:]) + 3
    return first + start + int(hits[0])*frame_bytes if hits.size else None


def trim_unconfirmed(buffer_bytes, total_bytes, onset_bytes):
    """Bound silence without resetting an active 16 kHz PCM16 short probe."""
    if buffer_bytes <= 1000 * 32:
        return False
    # VAD can return no spans during the first syllable. Let the 640 ms
    # command probe and the 800–1200 ms acknowledgment review finish first.
    return onset_bytes is None or total_bytes - onset_bytes >= 1200 * 32

SHORT_TURN = re.compile(
    r"(?:stop|pause|resume|continue|hold on|wait)(?: playback| speaking)?[.!]?"
    r"|(?:ok(?:ay)?|sounds good|got it|all right)[.!]?"
    r"|(?:who|what|which|where|when|how|why)\b[^.?!]*\?", re.I)


# The 16 kHz meeting finalizer normally pads even a two-second question to
# 30 seconds. Keep at least eleven seconds of trailing context for the bounded
# question path. Compact turns keep the original control vocabulary.
DIRECT_QUESTION = re.compile(
    r"(?:hey +)?(?:relay|vivic)[,: ]+(?:who|what|which|where|when|how|why)\b[^.?!/]*\?", re.I)


def bounded_turn(audio, transcribe, normal, compact):
    from copy import copy
    if not 0 < len(audio) <= 64000:
        return None
    short=len(audio)<=32000
    model=compact if short else normal
    if model is None:
        return None
    try:
        # The copy shares weights but not the method override. Concurrent
        # recognition and retries always keep the original decoder.
        decoder = copy(model)
        if decoder is model:
            return None
        encode = model.encode
        decoder.encode = lambda x: encode(np.ascontiguousarray(x[..., :1500]))
        candidate = transcribe(decoder, audio)
    except (AttributeError, TypeError, RuntimeError, ValueError):
        return None
    return candidate if (SHORT_TURN if short else DIRECT_QUESTION).fullmatch(candidate) else None


def decode_turn(audio, transcribe, normal, compact):
    # Recheck ambiguous speech on the same 16 kHz PCM. Never repair the
    # wake word in text or splice guesses from separate recognizers.
    if compact is not None and len(audio) <= 2 * 16000:
        candidate = transcribe(compact, audio)
        if SHORT_TURN.fullmatch(candidate):
            return candidate
    return transcribe(normal, audio)


class TurnPreview:
    """At most one private decode per turn. The final VAD owns all publication."""
    def __init__(self, decode):
        self.decode = decode
        self.pending = None
        self.samples = None

    async def _run(self, samples):
        start = perf_counter()
        text = await asyncio.to_thread(self.decode, samples)
        return text, perf_counter() - start

    def start(self, samples):
        if self.pending is None:
            self.samples = samples.copy()
            self.pending = asyncio.create_task(self._run(self.samples))

    def discard(self):
        if self.pending is not None:
            if self.pending.done() and not self.pending.cancelled():
                self.pending.exception()
            else:
                self.pending.cancel()
        self.pending = self.samples = None

    async def finish(self, samples):
        if self.pending is not None and self.samples.tobytes() == samples.tobytes():
            try:
                return (*await self.pending, True)
            except Exception:
                # Speculation is optional. Retry with the confirmed audio.
                pass
            finally:
                self.discard()
        self.discard()
        return (*await self._run(samples), False)
