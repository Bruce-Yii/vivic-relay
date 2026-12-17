"""Speaker-to-microphone room impulse response check. Delay and SNR metrics only.

Default run is a simulated self-test: sounddevice is never imported and no
device is opened. Pass --consent to play one quiet ~3 s sweep and measure the
real path. Audio is analysed in memory and never written to disk.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np

SWEEP_SECONDS = 2.0
LEAD_SECONDS = 0.25
TAIL_SECONDS = 0.75
LOW_LEVEL = 0.05  # sweep peak amplitude, about -26 dBFS


def make_sweep(rate, seconds=SWEEP_SECONDS, level=LOW_LEVEL, f1=200.0, f2=8000.0):
    count = int(rate * seconds)
    time = np.arange(count) / rate
    span = np.log(f2 / f1)
    phase = 2 * np.pi * f1 * seconds / span * (np.exp(span * time / seconds) - 1)
    sweep = np.sin(phase)
    fade = max(1, int(0.01 * rate))
    ramp = np.linspace(0.0, 1.0, fade)
    sweep[:fade] *= ramp
    sweep[-fade:] *= ramp[::-1]
    return sweep * level


def make_plan(rate, level=LOW_LEVEL):
    """Lead silence, sweep and tail so the played buffer is about 3 seconds."""
    lead = int(rate * LEAD_SECONDS)
    count = int(rate * SWEEP_SECONDS)
    played = np.zeros(lead + count + int(rate * TAIL_SECONDS))
    played[lead:lead + count] = make_sweep(rate, level=level)
    return played


def db(value):
    return float(20 * np.log10(max(value, 1e-12)))


def rms(samples):
    return float(np.sqrt(np.mean(np.square(samples)))) if len(samples) else 0.0


def measure(played, recorded, rate):
    """Deconvolve the recording with the played buffer, then read delay and SNR."""
    recorded = np.asarray(recorded, dtype=np.float64).reshape(-1)[:len(played)]
    size = 1 << (2 * len(played) - 1).bit_length()
    reference = np.fft.rfft(played, size)
    power = np.abs(reference) ** 2
    impulse = np.fft.irfft(
        np.fft.rfft(recorded, size) * np.conj(reference) / (power + 1e-3 * power.max()),
        size,
    )[:len(played)]
    peak = int(np.argmax(np.abs(impulse)))
    noise = float(np.median(np.abs(impulse)) / 0.6745)
    threshold = max(4.0 * noise, 0.1 * float(np.abs(impulse[peak])))
    arrival = int(np.argmax(np.abs(impulse) >= threshold))
    active = np.flatnonzero(played)
    start, stop = int(active[0]) + arrival, int(active[-1]) + 1 + arrival
    ambient = rms(recorded[:max(int(active[0]), 1)])
    return {
        "first_arrival_ms": round(arrival * 1000 / rate, 2),
        "peak_delay_ms": round(peak * 1000 / rate, 2),
        "snr_db": round(db(rms(recorded[start:stop])) - db(ambient), 2),
        "direct_snr_db": round(db(float(np.abs(impulse[peak]))) - db(noise), 2),
    }


def simulate(played, rate, seed=423):
    """Synthetic room: one direct path, two reflections and a noise floor."""
    room = np.zeros(len(played))
    for delay, gain in ((0.004, 1.0), (0.019, 0.35), (0.047, 0.12)):
        start = int(delay * rate)
        room[start:] += played[:len(played) - start] * gain
    return room + np.random.default_rng(seed).normal(0.0, 0.0004, len(played))


def capture(played, rate):
    """Only reached with --consent. Playback and capture stay in memory."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"work"/"relay-mic"))
    import sounddevice as sd

    try:
        recording = sd.playrec(played.astype(np.float32), samplerate=rate, channels=1, dtype="float32")
        sd.wait()
    finally:
        sd.stop()
    return np.asarray(recording, dtype=np.float64).reshape(-1)


def main():
    parser = argparse.ArgumentParser(description="Room impulse response check, metrics only.")
    parser.add_argument("--consent", action="store_true", help="allow speaker playback and microphone capture")
    parser.add_argument("--selftest", action="store_true", help="keep the simulated run even with --consent")
    parser.add_argument("--samplerate", type=int, default=48000)
    parser.add_argument("--level", type=float, default=LOW_LEVEL, help="sweep peak amplitude, keep it low")
    args = parser.parse_args()
    if not 0 < args.level <= 0.2:
        raise SystemExit("Keep --level between 0 and 0.2 so the sweep stays quiet.")
    rate = args.samplerate
    played = make_plan(rate, args.level)
    real = args.consent and not args.selftest
    if real:
        print("measuring the real speaker to microphone path", file=sys.stderr)
        recorded = capture(played, rate)
    else:
        print("simulated self-test, no device access", file=sys.stderr)
        recorded = simulate(played, rate)
    metrics = measure(played, recorded, rate)
    if not real:
        assert abs(metrics["first_arrival_ms"] - 4.0) < 1.0, metrics
        assert abs(metrics["peak_delay_ms"] - 4.0) < 1.0, metrics
        assert metrics["snr_db"] > 20 and metrics["direct_snr_db"] > 20, metrics
    print(json.dumps(metrics, sort_keys=True))


if __name__ == "__main__":
    main()
