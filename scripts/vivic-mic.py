"""Explicit opt-in input for Vivic. Never write microphone samples to disk."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"work"/"relay-mic"))
import sounddevice as sd


def capture():
    with sd.RawInputStream(samplerate=16000, channels=1, dtype="int16", blocksize=320) as mic:
        # Bound capture even if the paired browser disappears.
        for _ in range(9*60*50):
            data, overflow = mic.read(320)
            if overflow:
                raise RuntimeError("Audio overrun. Recheck the last statement.")
            sys.stdout.buffer.write(data)
            sys.stdout.buffer.flush()


if __name__ == "__main__":
    if sys.argv[1:] != ["--consent"]:
        raise SystemExit("Obtain participant consent before using --consent.")
    capture()
