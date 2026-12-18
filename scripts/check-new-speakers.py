"""Unseen speakers from Pete Warden's Speech Commands v0.02 test set, CC BY 4.0.
https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_test_set_v0.02.tar.gz
No extraction, microphone, network, or Jira access.
"""
import hashlib
import io
from pathlib import Path
import runpy
import tarfile
import zipfile
import numpy as np
import soundfile as sf

WORK = Path(__file__).resolve().parents[1] / 'work'
ARCHIVE = WORK / 'speech_commands_test_set_v0.02.tar.gz'
SHA = 'cc2a00c1147c2254e9be3fa0f779d8c17421dc349b86366567a8edfa9acd51df'
PAIRS = 24


def identify(path):
    return Path(path).name.split('_nohash_')[0]


def load(raw):
    x, sr = sf.read(io.BytesIO(raw), dtype='int16')
    assert sr == 16000 and x.ndim == 1
    return x, hashlib.sha256(x.tobytes()).digest()


def cases():
    with ARCHIVE.open('rb') as source:
        if hashlib.file_digest(source, 'sha256').hexdigest() != SHA:
            raise ValueError('Unexpected Speech Commands test archive')
    seen, fingerprints = set(), set()
    with zipfile.ZipFile(WORK/'mini_speech_commands.zip') as mini:
        for name in mini.namelist():
            if name.startswith('mini_speech_commands/') and name.endswith('.wav'):
                seen.add(identify(name))
                fingerprints.add(load(mini.read(name))[1])
    candidates = {'stop': {}, 'yes': {}}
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
            # Select one recording per speaker without looking at recognition.
            items = candidates[label]
            if speaker not in items or member.name < items[speaker][0]:
                items[speaker] = (member.name, x)

    def take(label, other):
        pool = candidates[label]
        keys = sorted(pool.keys()-seen, key=lambda k: (k in candidates[other], k))[:PAIRS]
        if len(keys) != PAIRS:
            raise ValueError('Not enough new speakers')
        seen.update(keys)
        for key in keys:
            x = pool[key][1].astype(float)
            x *= .6/np.max(abs(x))
            yield x[np.flatnonzero(abs(x)>.03)[0]:]

    stops = list(take('stop', 'yes'))
    answers = list(take('yes', 'stop'))
    mixed, controls = [], []
    for i, (x, y) in enumerate(zip(stops, answers)):
        a = np.zeros(48000)
        t = 6400 - (i%5+1)*800
        a[t:t+len(y)] = y
        controls.append(a.copy())
        a[6400:6400+len(x)] += x
        mixed.append(a)
    return mixed + controls


if __name__ == '__main__':
    runpy.run_path(str(Path(__file__).with_name('check-overlap-stream.py')),
                   init_globals={'holdout': cases()})
