"""Opt-in Windows speaker regression. No capture, cloud or Jira access."""
import argparse
import subprocess
import threading
import time
import wave
from pathlib import Path
import win32com.client

parser = argparse.ArgumentParser()
parser.add_argument('--speaker', required=True, action='store_true')
parser.parse_args()
root = Path(__file__).resolve().parents[1]
voice = win32com.client.Dispatch('SAPI.SpVoice')
voice.Voice = next(v for v in voice.GetVoices() if 'Zira' in v.GetDescription())
with wave.open(str(root/'work/room-mix.wav')) as f:
    assert (f.getframerate(), f.getnchannels(), f.getsampwidth()) == (16000,1,2)
    pcm = f.readframes(f.getnframes())

def feed():
    for pos in range(0,len(pcm),640):
        time.sleep(max(0,t0+pos/32000-time.perf_counter()))
        proc.stdin.write(pcm[pos:pos+640])
        proc.stdin.flush()
    proc.stdin.close()

with subprocess.Popen(['node','scripts/vivic-stream.mjs','--stdin','--timing'],cwd=root,
                      stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE) as proc:
    active = False
    results = []
    try:
        for line in proc.stderr:
            if not line.startswith(b'Timing '):
                continue
            _,_,event,*fields = line.decode().split()
            if event == 'ready':
                t0 = time.perf_counter()
                worker = threading.Thread(target=feed,daemon=True)
                worker.start()
                continue
            if event == 'final' and fields[:2] == ['question','owner']:
                voice.Speak('This is a speaker test. The issue is assigned to an application account. Assign a person and review the new version.',3)
                active = True
            if active and (event == 'interrupt' or (event == 'final' and fields[0]=='control')):
                now = time.perf_counter()-t0
                start = max(s for s in [19,35,51] if s<=now)
                playing = voice.Status.RunningState == 2
                voice.Speak('',3)
                done = voice.WaitUntilDone(1500)
                latency = round((time.perf_counter()-t0-start)*1000)
                print(start,event,playing,done,round((now-start)*1000),latency,flush=True)
                if playing and done and 0<latency<4000:
                    results.append(start)
                active = False
        assert proc.wait(timeout=10)==0 and results==[19,35,51], results
    finally:
        voice.Speak('',3)
        if proc.poll() is None:
            proc.kill()
