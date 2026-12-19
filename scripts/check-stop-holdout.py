"""Additional speaker-disjoint smoke test. Report errors, do not tune on this set."""
import hashlib, io, runpy, sys, re
from pathlib import Path
import numpy as np
from stop_score import detect
from overlap_stop import overlap_stop
if __name__=='__main__' and '--combined' in sys.argv:
    from overlap_metrics import passes_replay, replay_summary
    if set(sys.argv[1:])-{'--combined','--trace','--aligned'}:
        raise SystemExit('Use --combined with optional --trace and --aligned')
    trace=[arg for arg in ('--trace','--aligned') if arg in sys.argv]
    cohorts=[]
    for group in ('--extra','--reserved'):
        sys.argv=[__file__,group,'--stream',*trace]
        cohorts.append(runpy.run_path(__file__,run_name='__main__')['report']['stats'])
    print(replay_summary(*cohorts))
    raise SystemExit(0 if passes_replay(*cohorts) else 1)
data=runpy.run_path(str(Path(__file__).with_name('check-stream-overlap.py')))
z,word=data['z'],data['word']
seen=set('004ae714 00f0204f 012c8314 b87bdb22 97f4c236 563aa4e6'.split())
def take(label,count=15):
    out=[]
    for p in sorted(z.namelist()):
        if not p.startswith('mini_speech_commands/'+label+'/') or not p.endswith('.wav'):continue
        who=p.split('/')[-1].split('_')[0]
        if who in seen or int(hashlib.sha1(who.encode()).hexdigest()[:4],16)%10:continue
        seen.add(who)
        out.append(word(p.split('/',1)[1]))
        if len(out)==count:return out
    raise ValueError('insufficient speakers')
if '--full' in sys.argv:
    decode=runpy.run_path(str(Path(__file__).with_name('vivic-asr.py')))['decode']
reserved='--reserved' in sys.argv
extra=reserved or '--extra' in sys.argv
size=6 if reserved else 15
stream_cases=[] if '--stream' in sys.argv else None
if stream_cases is not None and not extra:
    raise SystemExit('Use --extra --stream for the speaker-disjoint replay')
if extra:
    # Consume the entire original regression cohort before reserving new pairs.
    for kind in ('stop','yes','stop','yes','left'):take(kind)
    # Skip the previous 15 pairs even when testing the new cohort alone.
    if reserved:
        take('stop')
        take('yes')
    if '--replay' in sys.argv:raise SystemExit('Generate regression fixtures without --extra')
for label in (['overlap','yes'] if extra else ['stop','yes','overlap','other']):

    if extra and label=='yes':
        # The same partners alone test false positives.
        words=others
    else:
        words=take({'overlap':'stop','other':'left'}.get(label,label),size)
    others=take('yes',size) if label=='overlap' else None
    hits=[]; fallback=0; repaired=[]
    if label=='overlap' and '--replay' in sys.argv:
        import soundfile as sf
        replay,sr=sf.read(data['work']/'room-late.wav')
    for i,x in enumerate(words):
        mix=np.zeros(32000)
        mix[6400:6400+len(x)]=x
        if others:
            y=others[i]
            start=6400-(i%5+1)*800 if extra else 4000
            mix[start:start+len(y)]+=y
            if '--replay' in sys.argv and i in (0,7,10):
                t={0:22,7:41,10:60}[i]
                idx=t*16000-6400
                replay[idx:idx+32000]=mix.clip(-1,1)
        if stream_cases is not None:
            stream_cases.append(np.pad(mix,(0,16000)))
            continue
        times=list(detect(io.BytesIO((mix.clip(-1,1)*32767).astype('<i2').tobytes())))
        hits.append(bool(times))
        if not times and '--full' in sys.argv:
            text=decode(mix.astype('float32'))
            if overlap_stop(text,mix):repaired.append(i)
            elif re.fullmatch(r'(?:(?:yes|yeah|okay|ok)[,.!]?\s+)?stop(?:[,.!]?\s+(?:yes|yeah))?[.!]?',text,re.I):fallback+=1
    if label=='overlap' and '--replay' in sys.argv:
        sf.write(data['work']/'room-missed.wav',replay,sr,subtype='PCM_16')
    if stream_cases is None:
        print(label,sum(hits),len(hits),'fallback',fallback,'overlap detector',repaired,flush=True)

if '--phase-sweep' in sys.argv:
    if (stream_cases is None or len(sys.argv)!=4 or
            set(sys.argv[1:]) not in ({'--extra','--stream','--phase-sweep'},
                                     {'--reserved','--stream','--phase-sweep'})):
        raise SystemExit('Use --extra or --reserved with --stream --phase-sweep')
    from overlap_metrics import match_control_leads
    aligned=match_control_leads(stream_cases)
    print('Keyword only. Repeat the same pairs at ten offsets inside a 10 ms frame.')
    failed=False
    for ms in range(10):
        results=[]
        for wave in aligned:
            # Prepend silence without wrapping samples or moving one talker alone.
            pcm=bytes(ms*32)+(wave*32767).astype('<i2').tobytes()
            results.append([t-400-ms for t in detect(io.BytesIO(pcm))])
        missed=[i for i,row in enumerate(results[:size]) if not row]
        invalid=[i for i,row in enumerate(results[:size]) if len(row)>1 or any(t<=0 for t in row)]
        false=[i for i,row in enumerate(results[size:]) if row]
        failed |= bool(missed or invalid or false)
        print(ms,'ms missed',missed,'early or repeated',invalid,'Yes false stops',false,
              'first hits ms',[row[0] if row else None for row in results[:size]],flush=True)
    raise SystemExit(int(failed))

if '--audit-pairs' in sys.argv:
    if stream_cases is None or '--desk-stream' in sys.argv:
        raise SystemExit('Use --extra or --reserved with --stream --audit-pairs')
    from overlap_metrics import match_control_leads
    aligned=match_control_leads(stream_cases)
    print('Keyword only. Milliseconds from Stop clip onset. Energy includes background noise.')
    errors=[]
    for i,(mix,yes) in enumerate(zip(aligned[:size],aligned[size:])):
        stop=mix-yes
        def events(wave):
            return [t-400 for t in detect(io.BytesIO((wave*32767).astype('<i2').tobytes()))]
        single,overlap=events(stop),events(mix)
        control=[t+(i%5+1)*50 for t in events(yes)]
        db=20*np.log10(np.linalg.norm(stop)/np.linalg.norm(yes))
        if len(single)!=1 or len(overlap)!=1 or min(single+overlap)<=0 or control:
            errors.append(i)
        print(i,'Stop/Yes dB',round(db,2),'solo',single,'mixed',overlap,'Yes from own onset',control)
    print('Failed pair indices',errors)
    raise SystemExit(int(bool(errors)))

if '--aligned' in sys.argv:
    if stream_cases is None:
        raise SystemExit('Use --aligned with --combined or --stream')
    from overlap_metrics import match_control_leads
    stream_cases=match_control_leads(stream_cases)
    print('Aligned Yes controls: identical PCM until Stop onset',flush=True)
if stream_cases is not None and __name__=='__main__':
    report=runpy.run_path(str(Path(__file__).with_name('check-overlap-stream.py')),
                   init_globals={'holdout':stream_cases})
