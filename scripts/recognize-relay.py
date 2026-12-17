"""Offline two-voice ASR evaluation. No initial prompt, constrained grammar or microphone."""
from pathlib import Path
from faster_whisper import WhisperModel
import json
import wave
import numpy as np

work = Path(__file__).resolve().parents[1] / "work"
audio = work / "relay-speech"
model = WhisperModel("base.en", device="cpu", compute_type="int8",
                     download_root=str(work / "relay-hf"), local_files_only=True)
rows = []
for path in sorted(audio.glob("*.wav")):
    with wave.open(str(path), "rb") as f:
        assert f.getsampwidth()==2 and f.getnchannels()==1
        samples = np.frombuffer(f.readframes(f.getnframes()), dtype="<i2") / 32768.
        pcm = np.interp(np.arange(0,len(samples),f.getframerate()/16000),np.arange(len(samples)),samples)
    segments, _ = model.transcribe(pcm.astype(np.float32), language="en", beam_size=5,
                                   condition_on_previous_text=False, temperature=0)
    text = " ".join(s.text.strip() for s in segments).strip()
    rows.append(dict(sample=path.stem, text=text))
    print(path.stem, text, flush=True)
if len(rows) != 16:
    raise RuntimeError("Run scripts/synthesize-relay.ps1 first")
(audio / "results.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
