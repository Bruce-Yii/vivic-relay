"""Run isolated speech and mixed turns through the actual streaming recognizer."""
from pathlib import Path
import io, zipfile, subprocess, time, json, sys
import numpy as np
import soundfile as sf

root = Path(__file__).resolve().parents[1]
work = root/'work'
z = zipfile.ZipFile(work/'mini_speech_commands.zip')
def word(path):
    x,rate=sf.read(io.BytesIO(z.read('mini_speech_commands/'+path)))
    assert rate==16000
    y=x*.6/np.max(np.abs(x))
    return y[np.flatnonzero(abs(y)>.03)[0]:]

cases=[]
for i,stop in enumerate(['b87bdb22_nohash_1','97f4c236_nohash_2','563aa4e6_nohash_2']):
    x=word('stop/'+stop+'.wav')
    other=sorted(p for p in z.namelist() if p.startswith('mini_speech_commands/yes/') and p.endswith('.wav'))[i]
    y=word(other.split('/',1)[1])
    for gain in (0,.35,1):
        s=np.zeros(48000)
        s[4000:4000+len(y)]=gain*y
        s[6400:6400+len(x)]+=x
        cases.append((i,gain,s))
    s=np.zeros(48000)
    s[4000:4000+len(y)]=y
    cases.append((i,'yes only',s))
if __name__=='__main__':
    # Three equal-peak overlaps after real owner questions. The 150ms
    # earlier Yes is preserved. Generate locally, never bundle in Forge.
    if (work/'room-late.wav').exists():
        mix,sr=sf.read(work/'room-late.wav')
        assert sr==16000
        for t,(_,_,sample) in zip([22,41,60],cases[2::4]):
            pos=int(t*sr)-6400
            mix[pos:pos+48000]=sample
        sf.write(work/'room-overlap.wav',mix.clip(-1,1),sr,subtype='PCM_16')
    if '--generate' in sys.argv:raise SystemExit()
    pcm=(np.clip(np.concatenate([c[2] for c in cases]),-1,1)*32767).astype('<i2').tobytes()
    with subprocess.Popen(['node','scripts/vivic-stream.mjs','--stdin','--timing','--check-stop'],cwd=root,
        stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE) as proc:
        for line in proc.stderr:
            if b' ready' in line:break
        start=time.monotonic()
        for i in range(0,len(pcm),640):
            time.sleep(max(0,start+i/32000-time.monotonic()))
            proc.stdin.write(pcm[i:i+640])
            proc.stdin.flush()
        out,logs=proc.communicate(timeout=30)
        assert proc.returncode==0, logs.decode(errors='replace')[-1200:]
        finals=[l.split() for l in logs.decode().splitlines() if ' final ' in l and l.startswith('Timing')]
        events=[json.loads(l)['data'] for l in out.splitlines()]
        lines=[e['text'] for e in events]
        print('local delayed acknowledgments',logs.count(b'Local ASR delayed acknowledgment'))
        assert len(lines)==len(finals)==len(cases), ('missing or merged turns',len(finals),lines)
        for i,(row,text) in enumerate(zip(finals,lines)):
            print(cases[i][:2],row[3],text)
        assert all(row[3]=='ack' for row in finals[3::4]), 'acknowledgment interrupted playback'
        print('controls',sum(row[3]=='control' for row in finals),'of 9')
        decisions=[row[3]=='control' or e.get('playback')=='stop' for row,e in zip(finals,events)]
        print('playback stops',sum(decisions),'of 9')
        assert decisions==[i%4!=3 for i in range(len(cases))], 'missed stop or false interruption'
        print('turns',len(lines),'of',len(cases))
        hits=[int(l.split()[-1]) for l in logs.decode().splitlines() if ' keyword ' in l]
        print('keyword timing',hits)
        # Each three-second case starts its stop sample at 400 ms.
        # Use stream sample positions, not delivery or physical output times.
        delays=[h%3000-400 for h in hits]
        print('keyword detection from onset (stream ms)',delays)
        print('equal-peak overlap (stream ms)',[h%3000-400 for h in hits if (h//3000)%4==2])
        assert [h//3000 for h in hits]==[i for i in range(len(cases)) if i%4!=3]
        assert all(400<=h%3000<=1350 for h in hits)
