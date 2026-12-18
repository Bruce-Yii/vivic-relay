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

if __name__ == '__main__':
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
