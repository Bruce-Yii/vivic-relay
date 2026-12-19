"""Unseen speakers from Pete Warden's Speech Commands v0.02 test set, CC BY 4.0.
https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_test_set_v0.02.tar.gz
No extraction, microphone, network, or Jira access.
"""
import hashlib
import itertools
import io
from pathlib import Path
import runpy
import sys
import tarfile
import zipfile
import numpy as np

WORK = Path(__file__).resolve().parents[1] / 'work'
ARCHIVE = WORK / 'speech_commands_test_set_v0.02.tar.gz'
SHA = 'cc2a00c1147c2254e9be3fa0f779d8c17421dc349b86366567a8edfa9acd51df'
PAIRS = 24


def identify(path):
    return Path(path).name.split('_nohash_')[0]


def load(raw):
    import soundfile as sf
    x, sr = sf.read(io.BytesIO(raw), dtype='int16')
    assert sr == 16000 and x.ndim == 1
    return x, hashlib.sha256(x.tobytes()).digest()


COMPETING = ('left', 'no', 'up', 'right', 'down', 'go')


def tail_level(word):
    """Last 10 ms RMS relative to peak, before any exact zero padding."""
    x = np.asarray(word, dtype=np.float64)
    active = np.flatnonzero(x)
    if not active.size:
        raise ValueError('Cannot audit a silent recording')
    end = int(active[-1]) + 1
    tail = x[max(0, end-160):end]
    return float(np.sqrt(np.mean(tail**2)) / np.max(abs(x)))


def audit_endings(targets, answers):
    # A high-energy boundary merits listening. It is not a reason to
    # exclude a case, move the time origin or assume the word was cut.
    for name, words in [('Stop', targets), ('Yes', answers)]:
        flags = {i:round(level, 3) for i, word in enumerate(words)
                 if (level := tail_level(word)) >= .20}
        print(name, 'high-energy endings (pair index, tail RMS / peak)', flags, flush=True)


def equal_rms_pair(x, y):
    """Match RMS over one second from each onset, including trailing silence."""
    if not all(0 < len(z) <= 16000 and np.all(np.isfinite(z)) and np.any(z)
               for z in (x, y)):
        raise ValueError('Expected two non-silent words up to one second each')
    a, b = (z / np.linalg.norm(z) for z in (x, y))
    # Same gain on both channels. Even coincident peaks cannot clip.
    gain = .98 / (np.max(abs(a)) + np.max(abs(b)))
    return a * gain, b * gain


def verify_archive():
    with ARCHIVE.open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != SHA:
            raise ValueError('Unexpected Speech Commands test archive')


def word(samples):
    x = samples.astype(float)
    x *= .6/np.max(abs(x))
    return x[np.flatnonzero(abs(x)>.03)[0]:]


def check_competing_stream(*, late_only=False, word_only=False):
    """Stress test only. These speakers can overlap training and development."""
    import stop_score
    from unittest.mock import patch
    original=stop_score.mixed_prefix

    def isolated(buf,age):
        if word_only:return original(buf,age) & stop_score.WORD_CONSENSUS
        return original(buf,age) & stop_score.LATE_CONSENSUS if age==800 else 0

    def replay(pcm):
        if not (late_only or word_only):
            return list(stop_score.detect(io.BytesIO(pcm)))
        with patch.object(stop_score,'score',lambda _:0),patch.object(stop_score,'mixed_prefix',isolated), \
                patch.object(stop_score,'early_overlap',lambda _:False),patch.object(stop_score,'ending_overlap',lambda _:False), \
                patch.object(stop_score,'finished_stop',lambda _:False):
            return list(stop_score.detect(io.BytesIO(pcm)))

    verify_archive()
    with zipfile.ZipFile(WORK/'mini_speech_commands.zip') as mini:
        training_pool={identify(name) for name in mini.namelist() if name.endswith('.wav')}
    bank={label:{} for label in ('yes',*COMPETING)}
    with tarfile.open(ARCHIVE,'r|gz') as source:
        for member in source:
            label=Path(member.name).parent.name
            if not member.isfile() or label not in bank or not member.name.endswith('.wav'):
                continue
            speaker=identify(member.name)
            if speaker not in bank[label]:
                bank[label][speaker]=word(load(source.extractfile(member).read())[0])
    partners=list(bank.pop('yes').items())
    count=attenuated=0
    alarms=[]
    separated=0
    separated_alarms=[]
    for label,words in bank.items():
        for speaker,x in words.items():
            j=(count+11)%len(partners)
            if speaker==partners[j][0]:
                j=(j+1)%len(partners)
            y=partners[j][1]
            audio=np.zeros(32000)
            start=6400-count%6*800
            audio[start:start+len(y)]+=y
            audio[6400:6400+len(x)]+=x
            # Use the same shared headroom as the positive mixtures.
            # Hard clipping creates harmonics unrelated to either word.
            if np.max(abs(audio))>1:
                attenuated+=1
                audio,_=fit_peak(audio,y)
            pcm=(audio*32767).astype('<i2').tobytes()
            hits=replay(pcm)
            if hits:
                alarms.append((label,count,hits))
            if speaker not in training_pool and partners[j][0] not in training_pool:
                separated+=1
                if hits:
                    separated_alarms.append(count)
            count+=1
    if count!=958:
        raise ValueError(f'Expected 958 mixtures, got {count}')
    print('Shared gain applied to',attenuated,'of',count,'mixtures')
    print('Word consensus only' if word_only else 'Late only' if late_only else 'All keyword paths','false stops',len(alarms),'of',count,alarms)
    print('Both speakers outside Mini Speech Commands',len(separated_alarms),'of',separated,separated_alarms)
    return bool(alarms)


def noisy_stop(noise, mixture, control):
    """Keep all of the Stop recording, including samples after the first second."""
    if len(noise)!=16000 or len(mixture)!=48000 or len(control)!=48000:
        raise ValueError('Invalid noisy Stop fixture length')
    voice = (mixture - control)[:32000]
    floor = noise.astype(float)
    rms = np.sqrt(np.mean(floor**2))
    if rms == 0:
        raise ValueError('Silent background')
    mix = np.tile(floor, 2) * (700 / rms) + voice * 32767
    return mix * min(1, 32767 / np.max(abs(mix)))


def fit_peak(mixture,control):
    """Preserve the level ratio and apply the same gain to the Yes control."""
    peak=np.max(abs(mixture))
    if peak<=1:
        return mixture,control
    gain=.98/peak
    return mixture*gain,control*gain


def cases(*, negatives=False, equal_rms=False, audit=False, remaining_yes=False, retakes=False,
          legacy_clipping=False, lead_adjustment_ms=0):
    if lead_adjustment_ms not in (-25,0,25):
        raise ValueError("Expected a lead adjustment of -25, 0 or 25 ms")
    verify_archive()
    seen, fingerprints = set(), set()
    with zipfile.ZipFile(WORK/'mini_speech_commands.zip') as mini:
        for name in mini.namelist():
            if name.startswith('mini_speech_commands/') and name.endswith('.wav'):
                seen.add(identify(name))
                fingerprints.add(load(mini.read(name))[1])
    labels = ('stop','yes',*COMPETING) if negatives or remaining_yes else ('stop','yes')
    candidates = {label: {} for label in labels}
    recordings = {}
    with tarfile.open(ARCHIVE, 'r|gz') as source:
        for member in source:
            label = Path(member.name).parent.name
            if not member.isfile() or label not in candidates or '_nohash_' not in member.name:
                continue
            speaker = identify(member.name)
            if speaker in seen:
                continue
            x, digest = load(source.extractfile(member).read())
            if digest in fingerprints:
                continue
            fingerprints.add(digest)
            if retakes:
                recordings.setdefault((label,speaker),[]).append((member.name,x))
            # Select one recording per speaker without looking at recognition.
            items = candidates[label]
            if speaker not in items or member.name < items[speaker][0]:
                items[speaker] = (member.name, x)

    alternatives = []
    def take(label, other, count=PAIRS):
        pool = candidates[label]
        keys = sorted(pool.keys()-seen, key=lambda k: (k in candidates[other], k))[:count]
        if len(keys) != count:
            raise ValueError('Not enough new speakers')
        seen.update(keys)
        for key in keys:
            if retakes:
                items = sorted(recordings[label,key],key=lambda item:item[0])
                assert items[0][0] == pool[key][0]
                alternatives.append([word(x) for _,x in items[1:]])
            yield word(pool[key][1])

    targets = list(take('stop', 'yes'))
    answers = list(take('yes', 'stop'))
    if retakes:
        return targets,answers,alternatives[:PAIRS],alternatives[PAIRS:]
    if audit:
        audit_endings(targets, answers)
    if negatives or remaining_yes:
        # Consume the positive cohort first so no speaker is shared.
        answers = list(take('yes', 'stop',len(COMPETING)))
        targets = [next(take(label, 'yes', 1)) for label in COMPETING]
    if remaining_yes:
        count=len(candidates['yes'].keys()-seen)
        if count<1:
            raise ValueError('No independent affirmative speakers')
        return list(take('yes','stop',count))
    mixed, controls = [], []
    for i, (x, y) in enumerate(zip(targets, answers, strict=True)):
        if equal_rms:
            x, y = equal_rms_pair(x, y)
        a = np.zeros(48000)
        t = 6400 - (i%5+1)*800 - 16*lead_adjustment_ms
        a[t:t+len(y)] = y
        control=a.copy()
        a[6400:6400+len(x)] += x
        if audit and np.any(abs(a)>1):
            print('Pair',i,'over-range samples',np.count_nonzero(abs(a)>1),
                  'legacy clipping' if legacy_clipping else 'shared gain applied',flush=True)
        if not legacy_clipping:
            a,control=fit_peak(a,control)
        controls.append(control)
        mixed.append(a)
    return mixed + controls


def check_retakes():
    """Change one recording at a time, keeping the speaker and onset fixed."""
    from stop_score import detect
    targets,answers,more_stop,more_yes = cases(retakes=True)
    failed=False
    for label,groups in [('Stop',more_stop),('Yes',more_yes),('Yes alone',more_yes)]:
        count=hits=duplicates=0
        errors=[]
        for i,group in enumerate(groups):
            for j,clip in enumerate(group,1):
                x=clip if label=='Stop' else targets[i]
                y=answers[i] if label=='Stop' else clip
                a=np.zeros(48000)
                t=6400-(i%5+1)*800
                a[t:t+len(y)]=y
                if label!='Yes alone':
                    a[6400:6400+len(x)]+=x
                pcm=(a.clip(-1,1)*32767).astype('<i2')
                events=list(detect(io.BytesIO(pcm.tobytes())))
                count+=1
                hits+=bool(events)
                duplicates+=len(events)>1
                expected=0 if label=='Yes alone' else 1
                if len(events)!=expected or (events and events[0]<400):
                    errors.append((i,j,events))
        if not count:
            raise ValueError('No alternate recordings')
        print(label,'triggered',hits,'of',count,'duplicates',duplicates,'errors',errors,flush=True)
        failed |= bool(errors)
    return failed


def check_negatives():
    """Independent non-command mixtures and forced affirmative review."""
    from stop_score import detect
    from overlap_stop import overlap_stop
    audio = cases(negatives=True)
    count = len(COMPETING)
    assert len(audio) == 2 * count
    alarms, replies = [], []
    for i, (mix, yes) in enumerate(zip(audio[:count], audio[count:], strict=True)):
        pcm = (mix.clip(-1,1)*32767).astype('<i2')
        if list(detect(io.BytesIO(pcm.tobytes()))):
            alarms.append(i)
        start = np.flatnonzero(yes)[0]
        if any(overlap_stop('yes',yes[start:start+n]) for n in (10240,16000,32000)):
            replies.append(i)
    print('Non-command mixtures',len(alarms),'of',count,alarms)
    print('Forced Yes review',len(replies),'of',count,replies)
    return bool(alarms or replies)


def check_ack_release():
    """Force a Yes transcript on equal-peak takeovers at four frame offsets."""
    from unittest.mock import patch
    from overlap_stop import isolated_ack
    script=str(Path(__file__).with_name("check-stop-holdout.py"))
    cohorts=[]
    for flag in ('--extra','--reserved'):
        with patch.object(sys,'argv',[script,flag,'--stream']):
            cohorts.append(runpy.run_path(script)['stream_cases'])
    cohorts.append(cases())
    if [len(group) for group in cohorts]!=[30,12,48]:
        raise ValueError("Expected the 15, 6 and 24 pair replays")
    alarms=[]
    eligible=0
    for group in cohorts:
        pairs=len(group)//2
        for i,x in enumerate(group):
            for shift in (0,80,160,240):
                a=(np.pad(x,(shift,0)).clip(-1,1)*32767).astype('<i2').astype('float32')/32768
                start=next(j for j in range(0,len(a),320) if np.mean(a[j:j+320]**2)>.0001)
                if any(isolated_ack(a[start:start+n]) for n in range(10240,12801,320)):
                    if i<pairs:
                        alarms.append((pairs,i,shift))
                    else:
                        eligible+=1
    print('Premature resume candidates on Stop mixtures',len(alarms),'of 180',alarms)
    print('Isolated Yes candidates',eligible,'of 180')
    return bool(alarms)


def check_resume_guard(levels=False):
    """Isolate the veto from true Stop actions, across four PCM alignments."""
    from unittest.mock import patch
    import stop_score
    controls = runpy.run_path(str(Path(__file__).with_name('check-stop-negatives.py')))
    with zipfile.ZipFile(WORK/'mini_speech_commands.zip') as archive:
        mini = list(controls['words'](archive,'yes'))
    if len(mini)!=75:
        raise ValueError('Unexpected validation speaker count')
    external = cases(negatives=True)[len(COMPETING):]
    # These sets use distinct speakers. Repeated alignments are not new voices.
    groups = [('Mini validation',mini),('External regression',cases()[PAIRS:]),
              ('Competing-word controls',external),
              ('Remaining external',cases(remaining_yes=True))]
    failed=False
    with patch.object(stop_score,'score',lambda _:0), patch.object(stop_score,'mixed_prefix',lambda *_:0), \
            patch.object(stop_score,'early_overlap',lambda _:False),patch.object(stop_score,'ending_overlap',lambda _:False), \
            patch.object(stop_score,'finished_stop',lambda _:False):
        gains=(.25,.5,1.,1.5,2.) if levels else (1.,)
        for label,clips in groups:
            flagged=[]
            added=[]
            for i,x in enumerate(clips):
                for gain,shift in itertools.product(gains,(0,40,80,120)):
                    pcm=(np.pad(x*gain,(6400+shift,12800)).clip(-1,1)*32767).astype('<i2')
                    warnings=[]
                    hits=list(stop_score.detect(io.BytesIO(pcm.tobytes()),
                        lambda start,end:warnings.append((start,end))))
                    if hits:
                        raise AssertionError('A veto became a command')
                    if warnings:
                        flagged.append((i,shift,gain))
                        if levels:
                            prior=[]
                            with patch.object(stop_score,'interrupted_ack',return_value=False):
                                list(stop_score.detect(io.BytesIO(pcm.tobytes()),
                                    lambda start,end:prior.append((start,end))))
                            if set(warnings)-set(prior):
                                added.append((i,shift,gain))
            if levels:
                print(label,'new vetoes from level edges',len(added),added,flush=True)
            print(label,'isolated Yes vetoes',len(flagged),'of',len(gains)*4*len(clips),
                  'across',len(clips),'speakers',flagged,flush=True)
            failed |= bool(flagged)
    return failed


def cross_pairs(targets,answers):
    """Keep each affirmative's lead while exchanging the Stop speaker."""
    if len(targets)!=len(answers) or len(targets)<2:
        raise ValueError('Expected matching speaker groups')
    for i,x in enumerate(targets):
        for j,y in enumerate(answers):
            if i==j:
                continue
            start=6400-(j%5+1)*800
            a=np.zeros(48000)
            a[start:start+len(y)]=y
            control=a.copy()
            a[6400:6400+len(x)]+=x
            yield i,j,*fit_peak(a,control)


def compare_cross_pairs():
    """Reused speakers and new combinations. Never count them as new people."""
    from unittest.mock import patch
    import stop_score
    targets,answers,*_=cases(retakes=True)
    if len(targets)!=PAIRS:
        raise ValueError('Unexpected speaker count')
    total=before_hits=after_hits=0
    invalid=[]
    changes=[]
    for i,j,mix,control in cross_pairs(targets,answers):
        pcm=paired_pcm([mix,control])[:96000]
        with patch.object(stop_score,'DENSE_CONSENSUS',0):
            before=list(stop_score.detect(io.BytesIO(pcm)))
        after=list(stop_score.detect(io.BytesIO(pcm)))
        total+=1
        before_hits+=bool(before)
        after_hits+=bool(after)
        if before!=after:
            changes.append((i,j,[t-400 for t in before],[t-400 for t in after]))
        if (len(after)>1 or after and after[0]<=400 or
                before and (not after or after[0]>before[0])):
            invalid.append((i,j))
    print('Stop mixtures only',total,'hits before/after',before_hits,after_hits)
    print('Changed timings (Stop index, Yes index, before ms, after ms)',changes)
    print('Premature, duplicate or regressed',invalid)
    return bool(invalid) or after_hits!=total or total!=PAIRS*(PAIRS-1)


def compare_confirmation(offsets=False):
    """Paired keyword ablation. Unchanged misses still fail the recall gate."""
    from unittest.mock import patch
    import stop_score
    failed=False
    counts={'lead-25':24,'lead+25':24} if offsets else {'extra':15,'reserved':6,'peak':24,'rms':24}
    for name,pairs in counts.items():
        if name in ('extra','reserved'):
            path=Path(__file__).with_name('check-stop-holdout.py')
            with patch.object(sys,'argv',[str(path),'--stream','--'+name]):
                clips=runpy.run_path(str(path))['stream_cases']
        else:
            delta={'lead-25':-25,'lead+25':25}.get(name,0)
            clips=cases(equal_rms=name=='rms',lead_adjustment_ms=delta)
        if len(clips)!=2*pairs:
            raise ValueError('Unexpected confirmation cohort')
        changes=[]
        misses=[]
        regressions=[]
        for i,a in enumerate(clips):
            pcm=(np.clip(a,-1,1)*32767).astype('<i2').tobytes()
            with patch.object(stop_score,'word_supported',return_value=False):
                before=list(stop_score.detect(io.BytesIO(pcm)))
            after=list(stop_score.detect(io.BytesIO(pcm)))
            if i<pairs and not after:
                misses.append(i)
            if (len(after)>1 or (after and (i>=pairs or after[0]<=400))
                    or (before and i<pairs and (not after or after[0]>before[0]))):
                regressions.append(i)
            if before!=after:
                changes.append((i,[t-400 for t in before],[t-400 for t in after]))
        print(name,'pairs',pairs,'changes (index, before ms, after ms)',changes,
              'misses',misses,'regressions or invalid events',regressions,flush=True)
        failed |= bool(misses or regressions)
    return failed


def compare_resume_guards():
    """Check the first 560 ms decision only, even when a real Stop would win."""
    from stop_score import uncertain_overlap, interrupted_ack, weak_lead
    failed=False
    for label,delta in (('short',-25),('original',0),('long',25),('matched RMS',0)):
        audio=cases(equal_rms=label=='matched RMS',lead_adjustment_ms=delta)
        before=after=0
        lost=[]
        count=0
        for i,x in enumerate(audio[:PAIRS]):
            for gain,shift in itertools.product((.25,.5,1.,1.5,2.),(0,40,80,120)):
                pcm=(np.pad(x*gain,(shift,0)).clip(-1,1)*32767).astype('<i2')
                samples=pcm.astype('float32')/32768
                levels=np.mean(samples[:len(samples)//160*160].reshape(-1,160)**2,axis=1)
                active=np.flatnonzero(levels>.0001)
                if not active.size:
                    raise ValueError('Missing voice in mixture')
                t=int(active[0])*160
                buf=np.pad(samples[max(0,t-3840):t+8960],(max(0,3840-t),0))
                if len(buf)!=12800:
                    raise ValueError('Incomplete window')
                old=uncertain_overlap(buf)
                new=(old and not weak_lead(buf)) or interrupted_ack(buf)
                count+=1
                before+=int(old)
                after+=int(new)
                if old and not new:
                    lost.append((i,gain,shift))
        print(label,'trials',count,'previous holds',before,'current holds',after,'lost',lost,flush=True)
        failed |= bool(lost) or count!=PAIRS*20
    return failed


def desk_timing_cases(render=cases):
    """Replay known timing-sensitive pairs, then the matching isolated Yes clips."""
    mixed,controls=[],[]
    for delta in (-25,25):
        audio=render(lead_adjustment_ms=delta)
        if len(audio)!=2*PAIRS:
            raise ValueError('Incomplete source for timing replay')
        for i in (0,1,4,16,17):
            mixed.append(audio[i])
            controls.append(audio[PAIRS+i])
    return mixed+controls


def paired_pcm(audio):
    """Verify the clock on the exact PCM delivered to the desk."""
    pcm=(np.asarray(audio).clip(-1,1)*32767).astype('<i2')
    if pcm.ndim!=2 or pcm.shape[1]!=48000 or len(pcm)<2 or len(pcm)%2:
        raise ValueError('Expected pairs of three-second clips')
    for mixed,control in zip(*np.split(pcm,2)):
        # Shared gain makes the first changed sample the added Stop.
        if not np.any(control) or np.any(mixed[:6400]!=control[:6400]) or mixed[6400]==control[6400]:
            raise ValueError('Expected the added voice at exactly 400 ms')
    return pcm.tobytes()


def weak_ack_cases():
    """Repeat the soft-onset regression at three gains with matching controls."""
    controls=runpy.run_path(str(Path(__file__).with_name('check-stop-negatives.py')))
    with zipfile.ZipFile(WORK/'mini_speech_commands.zip') as archive:
        voices=list(controls['words'](archive,'yes'))
    if len(voices)!=75:
        raise ValueError('Unexpected validation speaker count')
    voice=voices[23]
    yes=np.pad(voice,(6400,48000-6400-len(voice)))
    audio=cases()
    gains=(.25,.5,1.)
    # Subtract the matching Yes at shared gain to isolate each Stop.
    mixed=[yes*g+(audio[i]-audio[PAIRS+i])*g for i,g in enumerate(gains)]
    return mixed+[yes*g for g in gains]


if __name__ == '__main__':
    if sys.argv[1:] in (['--desk-timing'],['--desk-weak-ack']):
        import subprocess
        audio=desk_timing_cases() if sys.argv[1]=='--desk-timing' else weak_ack_cases()
        raw=paired_pcm(audio)
        result=subprocess.run(['node','scripts/check-desk-overlap.mjs',str(len(audio)//2),'--strict'],
                              cwd=WORK.parent,input=raw)
        raise SystemExit(result.returncode)
    if sys.argv[1:]==['--cross-pairs']:
        raise SystemExit(int(compare_cross_pairs()))
    if sys.argv[1:]==['--timing-offsets']:
        raise SystemExit(int(compare_confirmation(offsets=True)))
    if sys.argv[1:]==['--compare-confirmation']:
        raise SystemExit(int(compare_confirmation()))
    if sys.argv[1:]==['--competing-word']:
        raise SystemExit(int(check_competing_stream(word_only=True)))
    if sys.argv[1:] in (['--competing-stream'],['--competing-late']):
        raise SystemExit(int(check_competing_stream(late_only='--competing-late' in sys.argv)))
    if sys.argv[1:]==['--retakes']:
        raise SystemExit(int(check_retakes()))
    if sys.argv[1:]==['--guard-mixtures']:
        raise SystemExit(int(compare_resume_guards()))
    if sys.argv[1:]==['--guard-levels']:
        raise SystemExit(int(check_resume_guard(levels=True)))
    if sys.argv[1:]==['--guard-resume']:
        raise SystemExit(int(check_resume_guard()))
    if sys.argv[1:]==['--ack-release']:
        raise SystemExit(int(check_ack_release()))
    if '--negatives' in sys.argv:
        if sys.argv[1:] != ['--negatives']:
            raise SystemExit('Use --negatives alone for offline negative controls')
        raise SystemExit(int(check_negatives()))
    flags = set(sys.argv[1:])
    if flags == {'--manual-recovery'}:
        import subprocess
        pcm = (np.concatenate(cases())*32767).astype('<i2').tobytes()
        subprocess.run(['node','scripts/check-desk-overlap.mjs',str(PAIRS),'--manual-recovery'],
                       cwd=WORK.parent, input=pcm, check=True)
        raise SystemExit(0)
    if '--backgrounds' in flags:
        import subprocess
        if flags - {'--backgrounds', '--trace', '--with-speech'}:
            raise SystemExit('Use --backgrounds with optional --trace or --with-speech')
        verify_archive()
        clips = []
        with tarfile.open(ARCHIVE, 'r|gz') as source:
            for member in source:
                if (member.isfile() and Path(member.name).parent.name == '_silence_'
                        and member.name.endswith('.wav')):
                    clips.append(load(source.extractfile(member).read())[0])
        if len(clips) != 408 or any(len(x) != 16000 for x in clips):
            raise ValueError('Unexpected background cohort')
        args = ['node', 'scripts/check-desk-overlap.mjs', str(len(clips)), '--backgrounds']
        if '--trace' in flags:
            args.append('--trace')
        if '--with-speech' in flags:
            # One isolated Stop per pair, recovered by removing the exact
            # shared-gain Yes control. Preserve its 400 ms onset.
            audio = cases()
            for i, noise in enumerate(clips):
                j = i % PAIRS
                clips[i] = noisy_stop(noise, audio[j], audio[j+PAIRS])
            args.append('--with-speech')
        subprocess.run(args, cwd=WORK.parent, input=np.concatenate(clips).astype('<i2').tobytes(), check=True)
        raise SystemExit(0)
    if '--gain-sweep' in flags:
        import subprocess
        if flags - {'--gain-sweep', '--trace', '--equal-rms'}:
            raise SystemExit('Use --gain-sweep with optional --trace or --equal-rms')
        audio = cases(equal_rms='--equal-rms' in flags)
        pcm = (np.concatenate(audio)*32767).astype('<i2').tobytes()
        args=['node','scripts/check-desk-overlap.mjs',str(PAIRS),'--gain-sweep']
        if '--trace' in flags:args.append('--trace')
        subprocess.run(args,cwd=WORK.parent,input=pcm,check=True)
        raise SystemExit(0)
    if flags == {'--audit'}:
        cases(audit=True)
        raise SystemExit(0)
    if flags - {'--equal-rms', '--trace', '--strict', '--desk-stream','--legacy-clipping'}:
        raise SystemExit('Expected --equal-rms, --trace, --strict, --legacy-clipping or --desk-stream')
    rms = '--equal-rms' in flags
    legacy = '--legacy-clipping' in flags
    if rms and legacy:
        raise SystemExit('Legacy clipping applies only to equal peaks')
    if rms:
        print('Equal one-second RMS, shared gain, no peak clipping', flush=True)
    runpy.run_path(str(Path(__file__).with_name('check-overlap-stream.py')),
                   init_globals={'holdout': cases(equal_rms=rms, audit=True,legacy_clipping=legacy)})
