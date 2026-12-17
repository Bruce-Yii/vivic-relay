"""Exercise real-time recognition, without sending anything to Jira or speakers."""
import json
import subprocess
import time
from pathlib import Path
from math import gcd
import soundfile as sf
import numpy as np
from scipy.signal import resample_poly

root = Path(__file__).resolve().parents[1]
def read(path):
    x, hz = sf.read(root/'work'/path)
    r = gcd(16000, hz)
    return resample_poly(x, 16000//r, hz//r)

def silence(seconds):
    return np.zeros(round(16000*seconds))

def leaked(x):
    # Attenuated reply and two delayed reflections, with a quiet noise floor.
    # Include a late copy at the measured 560.12 ms device-path peak.
    # The gain is synthetic. No captured audio is used here.
    out = np.zeros(len(x)+8962)
    for delay, gain in [(0,.30),(720,.09),(2240,.04),(8962,.05)]:
        out[delay:delay+len(x)] += x*gain
    return out+np.random.default_rng(423).normal(0,.00035,len(out))

x = read('relay-continuous/David-hey.wav')
echo = leaked(read('relay-echo.wav'))
audio = np.concatenate([x[12*16000:15*16000],silence(1.2),echo,silence(1),
                        x[15*16000:17*16000],silence(.8),x[4*16000:8*16000],silence(1)])
pcm = (np.clip(audio,-1,1)*32767).astype('<i2').tobytes()
with subprocess.Popen(['node','scripts/vivic-stream.mjs','--stdin'],cwd=root,
                      stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE) as proc:
    start=time.monotonic()
    for pos in range(0,len(pcm),640):
        proc.stdin.write(pcm[pos:pos+640])
        proc.stdin.flush()
        time.sleep(max(0,start+(pos+640)/32000-time.monotonic()))
    stdout, stderr = proc.communicate(timeout=30)
    lines=[json.loads(l)['data']['text'] for l in stdout.splitlines()]
    print(lines,stderr.decode()[:360])
    assert proc.returncode==0
    assert len(lines)==3, 'echo entered the meeting'
    assert 'blocking' in lines[0].lower() and 'owns' in lines[1].lower()
    assert '5%' in lines[2]
    assert stderr.count(b'Read requested')==2
