"""Real-time regression for the original misses, plain yes and meeting acknowledgments."""
from pathlib import Path
from threading import Thread
import subprocess, time, runpy, sys
import numpy as np
import soundfile as sf

from overlap_metrics import holdout_stats, passes_replay

root=Path(__file__).resolve().parents[1]
work=root/'work'
rapid='--rapid' in sys.argv
if rapid:
    if 'holdout' in globals() or '--desk-stream' in sys.argv:
        raise SystemExit('Run check-overlap-stream.py --rapid separately')
    data=runpy.run_path(str(Path(__file__).with_name('check-stream-overlap.py')))
    def trimmed(case):
        x=case[2]
        active=np.flatnonzero(abs(x)>.015)
        return x[active[0]:active[-1]+1]
    stops=data['cases'][::4]
    replies=stops+data['cases'][3::4]
    cases=[]
    turns=[]
    for first in stops:
        for second in replies:
            x,y=trimmed(first),trimmed(second)
            start=6400+len(x)+5600  # 350 ms quiet between the two words
            pair=np.zeros(48000)
            pair[6400:6400+len(x)]=x
            pair[start:start+len(y)]=y
            cases.append(pair)
            turns.append((start/16,second[1]!='yes only'))
elif 'holdout' in globals():
    cases=holdout
    assert len(cases) in (12,30,48) and all(len(case)==48000 for case in cases)
    pairs=len(cases)//2
else:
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
if '--desk-stream' in sys.argv:
    if 'holdout' not in globals():
        raise SystemExit('Use check-stop-holdout.py --reserved --stream --desk-stream')
    strict = ['--strict'] if '--strict' in sys.argv else []
    subprocess.run(['node','scripts/check-desk-overlap.mjs',str(pairs),*strict],
                   cwd=root,input=pcm,check=True)
    raise SystemExit(0)
with subprocess.Popen(['node','scripts/vivic-stream.mjs','--stdin','--timing','--check-stop'],cwd=root,
        stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE) as p:
    startup=[]
    for line in p.stderr:
        startup.append(line)
        if b' ready' in line:break
    else:
        raise RuntimeError(b''.join(startup).decode(errors='replace')[-1000:] or 'ASR did not become ready')
    # Windows pipes can fill before the last frame of the 48-case replay.
    # Drain diagnostics while feeding PCM so neither child blocks the other.
    diagnostic=[]
    reader=Thread(target=lambda: diagnostic.append(p.stderr.read()),daemon=True)
    reader.start()
    start=time.monotonic()
    for i in range(0,len(pcm),640):
        time.sleep(max(0,start+i/32000-time.monotonic()))
        p.stdin.write(pcm[i:i+640])
        p.stdin.flush()
    p.stdin.close()
    try:
        p.wait(timeout=30)
    except subprocess.TimeoutExpired:
        p.kill()
        raise
    reader.join()
    logs=diagnostic[0]
    assert p.returncode==0
    actions=[line.split() for line in logs.decode().splitlines() if line.startswith('Timing') and line.split()[2] in ('keyword','overlap')]
    indices=[int(a[3])//3000 for a in actions]
    if rapid:
        if any(i<0 or i>=len(turns) for i in indices):
            raise SystemExit('event outside the replay')
        correct=0
        for i,(start,expect) in enumerate(turns):
            events=[int(row[3])-3000*i for j,row in zip(indices,actions) if j==i]
            first=[t for t in events if 400<=t<start]
            second=[t for t in events if start<=t]
            ok=len(events)==1+int(expect) and len(first)==1 and len(second)==int(expect)
            correct+=int(ok)
            print(i,'Stop' if expect else 'Yes','second onset',start,'events',events,'ok',ok)
        print('rapid pairs',correct,'/',len(turns))
        raise SystemExit(0 if correct==len(turns) else 1)
    if 'holdout' not in globals():
        print(actions)
        assert indices==[0,1,2], 'missed a takeover or interrupted an acknowledgment'
    else:
        # Group by detection sample. Latency is measured at the receiving end
        # of the stream, never at the physical speaker.
        if '--trace' in sys.argv:
            for row in logs.decode().splitlines():
                if row.startswith(('Timing','Corroborated stop')):print(row)
        stats=holdout_stats(actions,pairs)
        delays,missed,false_hits=stats['delays'],stats['missed'],stats['false_hits']
        matched=stats['matched']
        print('overlap',pairs-len(missed),'/',pairs,'missed',missed)
        print('yes-only triggers',false_hits,'duplicates',len(indices)-len(delays),
              'corroborations merged',logs.count(b'Corroborated stop'))
        print('first event from stop onset, stream ms',matched)
        if stats['slow']:print('first hits over 900 ms',stats['slow'])
        if matched:print('median ms',np.median(list(matched.values())))
        print('holdout hits',stats['hits'],'/',pairs,'missed',len(missed),
              'duplicates',stats['duplicates'],'false positives',len(false_hits),
              'nearest-rank p95 ms',stats['p95'],'max ms',stats['max'])
        if not stats['hits']:print('zero holdout hits: latency p95 and max undefined')
        print('premature',stats['premature'],'cohort gate',passes_replay(stats))
        if '--strict' in sys.argv and not passes_replay(stats):
            raise SystemExit(1)
