"""Check timings without opening a device or sending anything to Jira."""
from stop_score import detect
import runpy,io
from pathlib import Path
import soundfile as sf
test=runpy.run_path(str(Path(__file__).with_name('check-stream-overlap.py')))
cases,work=test['cases'],test['work']
for speaker,gain,audio in cases:
    events=list(detect(io.BytesIO((audio.clip(-1,1)*32767).astype('<i2').tobytes())))
    print(speaker,gain,events)
    assert len(events)==(0 if gain=='yes only' else 1)
for name in ('room-late.wav','room-overlap.wav','relay-continuous/David-hey.wav','relay-continuous/Zira-hey.wav'):
    events=list(detect(io.BytesIO(sf.read(work/name,dtype='int16')[0].tobytes())))
    print(name,events)
    expected=[22000,41000,60000] if name.startswith('room-') else [19500]
    assert len(events)==len(expected)
    assert all(0<=event-start<1500 for event,start in zip(events,expected))
