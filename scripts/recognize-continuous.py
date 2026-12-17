"""Build a continuous synthetic meeting, then recover turns using only audio."""
from pathlib import Path
import json
import wave
import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps

work = Path(__file__).resolve().parents[1] / "work"
audio = work / "relay-speech"
dest = work / "relay-continuous"
dest.mkdir(exist_ok=True)
model = WhisperModel("base.en", device="cpu", compute_type="int8",
                     download_root=str(work / "relay-hf"), local_files_only=True)


def assemble(first, second, hey):
    chunks = []
    for i, number in enumerate([0, 1, 2, 3, 5, 4, 6, 7]):
        voice = (first, second)[i % 2]
        clip = work / f"relay-hey-{voice}.wav" if hey and number == 5 else audio / f"{voice}-{number}.wav"
        with wave.open(str(clip)) as f:
            if f.getsampwidth() != 2 or f.getnchannels() != 1:
                raise ValueError("Expected mono PCM16")
            x = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2")
            chunks.append(np.interp(np.arange(0, len(x), f.getframerate()/16000), np.arange(len(x)), x))
            chunks.append(np.zeros(8000))
    path = dest / (first + ("-hey" if hey else "") + ".wav")
    with wave.open(str(path), "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        out.writeframes(np.concatenate(chunks).astype("<i2").tobytes())
    return path


def recognize(path):
    with wave.open(str(path), "rb") as f:
        pcm = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2").astype(np.float32) / 32768
    rows = []
    for span in get_speech_timestamps(pcm, VadOptions(min_silence_duration_ms=450, speech_pad_ms=240)):
        segments, _ = model.transcribe(pcm[span["start"]:span["end"]], language="en",
                                       condition_on_previous_text=False, temperature=0, beam_size=5)
        text = " ".join(s.text.strip() for s in segments).strip()
        rows.append(dict(start=span["start"]/16000, end=span["end"]/16000, text=text))
        print(path.stem, rows[-1], flush=True)
    return rows


results = {}
for a, b in [("David", "Zira"), ("Zira", "David")]:
    for hey in (False, True):
        recording = assemble(a, b, hey)
        results[recording.stem] = recognize(recording)
(dest / "results.json").write_text(json.dumps(results, indent=2), encoding="utf-8")
