"""Real-time regression for the original misses, plain yes and meeting acknowledgments."""
from pathlib import Path
import subprocess, time, runpy, sys
import numpy as np
import soundfile as sf
root=Path(__file__).resolve().parents[1]
work=root/'work'
if not (work/'room-missed.wav').exists():
    subprocess.run([sys.executable,'scripts/check-stop-holdout.py','--replay'],check=True,cwd=root)
audio,rate=sf.read(work/'room-missed.wav')
assert rate==16000
cases=[audio[(t-1)*rate:(t+2)*rate] for t in (22,41,60)]
data=runpy.run_path(str(Path(__file__).with_name('check-stream-overlap.py')))
cases.extend(c[2] for c in data['cases'][3::4])
for name in ['David','Zira']:
    a,sr=sf.read(work/'relay-continuous'/(name+'-hey.wav'))
    assert sr==rate
    cases.append(a[17*sr:19*sr])
    cases.append(np.zeros(sr))
pcm=(np.concatenate(cases).clip(-1,1)*32767).astype('<i2').tobytes()
with subprocess.Popen(['node','scripts/vivic-stream.mjs','--stdin','--timing','--check-stop'],cwd=root,
        stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE) as p:
    for line in p.stderr:
        if b' ready' in line:break
    start=time.monotonic()
    for i in range(0,len(pcm),640):
        time.sleep(max(0,start+i/32000-time.monotonic()))
        p.stdin.write(pcm[i:i+640])
        p.stdin.flush()
    _,logs=p.communicate(timeout=30)
    assert p.returncode==0
    actions=[line.split() for line in logs.decode().splitlines() if line.startswith('Timing') and line.split()[2] in ('keyword','overlap')]
    print(actions)
    assert [int(a[3])//3000 for a in actions]==[0,1,2], 'missed a takeover or interrupted an acknowledgment'
