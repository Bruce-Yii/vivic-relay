"""False-stop regression on isolated non-command words and playback fixtures.

The corpus is the same Mini Speech Commands archive as check-stop-holdout.
Each label uses one recording per validation speaker. No microphone or Jira.
"""
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import zipfile

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly
from stop_score import detect

root = Path(__file__).resolve().parents[1]

def triggers(samples):
    pcm = (np.pad(samples, (6400, 9600)).clip(-1, 1)*32767).astype('<i2')
    return bool(list(detect(io.BytesIO(pcm.tobytes()))))

def words(archive, label):
    seen = set()
    for name in sorted(archive.namelist()):
        if not name.startswith(f'mini_speech_commands/{label}/') or not name.endswith('.wav'):
            continue
        speaker = Path(name).name.split('_')[0]
        if speaker in seen or int(hashlib.sha1(speaker.encode()).hexdigest()[:4], 16) % 10:
            continue
        seen.add(speaker)
        audio, rate = sf.read(io.BytesIO(archive.read(name)))
        assert rate == 16000
        audio *= .6 / np.max(abs(audio))
        yield audio[np.flatnonzero(abs(audio) > .03)[0]:]

def fixtures():
    for path in sorted((root/'work/relay-speech').glob('*.wav')):
        if path.stem.endswith('-7'):  # "Stop" is a positive example.
            continue
        audio, rate = sf.read(path)
        yield resample_poly(audio, 16000, rate)

def competing(archive, count=12):
    """Repeat equal-peak mixtures with no Stop. Speakers may recur across trials."""
    yes=list(words(archive,'yes'))
    for label in ('left','no','up','right','down','go'):
        for i,(x,y) in enumerate(zip(words(archive,label),yes)):
            if i>=count:break
            audio=np.zeros(32000)
            start=6400-(i%5+1)*800
            audio[start:start+len(y)]+=y
            audio[6400:6400+len(x)]+=x
            yield label,i,audio

def summaries():
    for path in sorted((root/'src/forge-app/resources/relay/audio').glob('*.mp3')):
        pcm = subprocess.check_output(['ffmpeg','-v','error','-i',str(path),
                                       '-ar','16000','-ac','1','-f','f32le','pipe:1'])
        yield np.frombuffer(pcm, '<f4')

def check(label, samples, expected):
    results = [triggers(x) for x in samples]
    print(label, sum(results), 'false triggers in', len(results), flush=True)
    if len(results) != expected:
        raise ValueError(f'{label}: expected {expected} clips, got {len(results)}')
    return sum(results)

def controls():
    with zipfile.ZipFile(root/'work/mini_speech_commands.zip') as archive:
        cases=[(f'{label}+yes/{i}',x) for label,i,x in competing(archive)]
        for label in ('yes','left','no','up','right','down','go'):
            cases.extend((f'{label}/{i}',np.pad(x,(6400,16000)))
                         for i,x in enumerate(words(archive,label)))
    cases.extend((f'playback/{i}',np.pad(x,(6400,16000)))
                 for i,x in enumerate([*fixtures(),*summaries()]))
    if len(cases)!=620:
        raise ValueError('Expected 620 trials including 14 synthesized phrases and 6 replies')
    return cases

def check_pairs(late):
    """Isolate one consensus path on a second pairing of familiar speakers."""
    from unittest.mock import patch
    import stop_score
    original=stop_score.mixed_prefix

    endpoint,flag=((800,stop_score.LATE_CONSENSUS) if late else (480,stop_score.EARLY_CONSENSUS))

    def isolated(buf,age):
        return original(buf,age) & flag if age==endpoint else 0

    alarms=[]
    count=0
    with zipfile.ZipFile(root/'work/mini_speech_commands.zip') as archive, \
            patch.object(stop_score,'score',lambda _:0), \
            patch.object(stop_score,'mixed_prefix',isolated), \
            patch.object(stop_score,'early_overlap',lambda _:False),patch.object(stop_score,'ending_overlap',lambda _:False), \
            patch.object(stop_score,'finished_stop',lambda _:False):
        partners=list(words(archive,'yes'))
        for j,label in enumerate(('left','no','up','right','down','go')):
            for i,x in enumerate(words(archive,label)):
                # Rotate partners and vary the lead from simultaneous to 250 ms.
                y=partners[(i+17+j*7)%len(partners)]
                audio=np.zeros(32000)
                start=6400-((i+j)%6)*800
                audio[start:start+len(y)]+=y
                audio[6400:6400+len(x)]+=x
                pcm=(audio.clip(-1,1)*32767).astype('<i2').tobytes()
                count+=1
                if list(detect(io.BytesIO(pcm))):alarms.append((label,i))
    if count!=453:raise ValueError('Expected 453 rotated pairs')
    print(endpoint,'ms false stops',len(alarms),'of',count,alarms)
    return bool(alarms)


def check_prefix():
    """Isolate the prefix vote, including onset resets, on four frame offsets."""
    from unittest.mock import patch
    cases=controls()
    alarms=[]
    # Disable the independent rolling classifier to attribute any errors
    # specifically to prefix voting. The default and --competing run both.
    with patch('stop_score.score', lambda _: 0):
        for shift in (0,40,80,120):
            for label,x in cases:
                if triggers(np.pad(x,(shift,0))):
                    alarms.append((label,shift))
    print('Prefix false triggers',len(alarms),'of',4*len(cases),alarms)
    return bool(alarms)

def check_late_probe():
    """Force a positive English hint and vary the alignment of the input."""
    from overlap_stop import possible_mixture, late_mixture
    cases=controls()
    alarms=[]
    for shift in (0,80,160,240):
        for label,x in cases:
            a=(np.pad(x,(shift,0)).clip(-1,1)*32767).astype('<i2').astype('float32')/32768
            start=next((i for i in range(0,len(a),320) if np.mean(a[i:i+320]**2)>.0001),None)
            if start is None:raise ValueError('No speech in '+label)
            if not possible_mixture(a[start:start+7680]):continue
            if late_mixture(a[max(0,start-1920):start+12800]):
                alarms.append((label,shift//16))
    print('Forced English hint false triggers',len(alarms),'of',4*len(cases),alarms)
    return bool(alarms)

def after_stop():
    """Measure a second word following a brief Stop and 350 ms of quiet."""
    import runpy
    data=runpy.run_path(str(Path(__file__).with_name('check-stream-overlap.py')))
    first=data['cases'][8][2]
    active=np.flatnonzero(abs(first)>.015)
    lead=np.r_[np.zeros(6400),first[active[0]:active[-1]+1],np.zeros(5600)]
    failed=False
    with data['z'] as archive:
        for label,count in dict(yes=75,left=79,right=68,up=80,down=76,no=75,go=75,stop=58).items():
            samples=list(words(archive,label))
            if len(samples)!=count:raise ValueError('Unexpected speaker count for '+label)
            errors=[]
            for i,y in enumerate(samples):
                pcm=(np.r_[lead,y,np.zeros(9600)]*32767).astype('<i2')
                events=list(detect(io.BytesIO(pcm.tobytes())))
                early=sum(400<=t<len(lead)/16 for t in events)
                late=sum(t>=len(lead)/16 for t in events)
                if early!=1 or late!=int(label=='stop') or len(events)!=early+late:
                    errors.append(i)
            print(label,'correct',count-len(errors),'/',count,'errors',errors,flush=True)
            failed|=bool(errors)
    return failed


if __name__ == '__main__':
    if sys.argv[1:]==['--after-stop']:
        raise SystemExit(int(after_stop()))
    if sys.argv[1:] in (['--early-pairs'],['--late-pairs']):
        raise SystemExit(int(check_pairs('--late-pairs' in sys.argv)))
    if '--prefix' in sys.argv:
        raise SystemExit(int(check_prefix()))
    if '--late-probe' in sys.argv:
        raise SystemExit(int(check_late_probe()))
    if '--competing' in sys.argv:
        with zipfile.ZipFile(root/'work/mini_speech_commands.zip') as archive:
            trials=list(competing(archive))
        if len(trials)!=72:raise ValueError('Expected 72 mixtures')
        alarms=[(label,i) for label,i,audio in trials if triggers(audio)]
        print('Competing non-command false triggers',len(alarms),'of',len(trials),alarms)
        raise SystemExit(int(bool(alarms)))
    if '--ack-only' in sys.argv:
        from overlap_stop import overlap_stop
        # Force the affirmative path even when the ASR would have returned
        # a different word. Exercise both partial and final crops.
        with zipfile.ZipFile(root/'work/mini_speech_commands.zip') as archive:
            clips = list(words(archive, 'yes'))
        if len(clips) != 75:
            raise ValueError('Expected 75 affirmative speakers')
        alarms = []
        for i, sample in enumerate(clips):
            audio = np.pad(sample, (0, 16000))
            if any(overlap_stop('yes', audio[:n]) for n in (10240, 16000, len(audio))):
                alarms.append(i)
        print('Forced affirmative false triggers', len(alarms), 'of', len(clips), alarms)
        raise SystemExit(int(bool(alarms)))
    failed = 0
    with zipfile.ZipFile(root/'work/mini_speech_commands.zip') as archive:
        for label, count in dict(yes=75,left=79,right=68,up=80,down=76,no=75,go=75).items():
            failed += check(label, words(archive, label), count)
    failed += check('playback', summaries(), 6)
    if (root/'work/relay-speech').is_dir():
        failed += check('meeting', fixtures(), 14)
    else:
        print('Meeting clips not installed. Run scripts/synthesize-relay.ps1 to include them.')
    if failed:
        raise SystemExit(f'{failed} false stops')
