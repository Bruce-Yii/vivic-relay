"""Secondary check for affirmative speech obscuring a second speaker.
Never infer a command from acknowledgment text alone.
"""
from pathlib import Path
import re
import numpy as np
import onnxruntime as ort
from stop_features import features

opts=ort.SessionOptions()
opts.intra_op_num_threads=1
def load(path):
    return ort.InferenceSession(str(path),opts,providers=['CPUExecutionProvider'])
def logits(model,x):
    key=model.get_inputs()[0].name
    pred=np.concatenate([model.run(None,{key:row[None]})[0] for row in x])
    p=np.exp(pred-pred.max(axis=1,keepdims=True))
    return p[:,1]/p.sum(axis=1)
def inspect_turn(audio):
    # Shift the crop start to separate a late entering voice. Do not
    # assume a known time offset between the speakers.
    if len(audio)<3200:return None
    x=np.asarray(audio,dtype='float32')
    onset=np.flatnonzero(abs(x)>max(.008,.045*np.max(abs(x))))
    if not onset.size:return None
    x=x[onset[0]:]
    last=min(len(x),19200)
    x=np.pad(x,(0,12800))
    windows=[]
    for start in range(0,min(last-3200,8000),640):
        for end in range(start+3840,min(last+1920,start+12800)+1,640):
            win=np.zeros(12800,dtype='float32')
            win[start-end:]=x[start:end]
            windows.append(win)
    if not windows:return None
    return np.stack(windows)


mixed=load(Path(__file__).with_name('stop-mixed.onnx'))
double=load(Path(__file__).with_name('stop-double.onnx'))

def overlap_stop(text,audio):
    if not re.fullmatch(r'(?:yes|yeah)[,.!?]*',text.strip(),re.I):return False
    windows=inspect_turn(audio)
    if windows is None:return False
    # Votes are monotonic. Stop once both models have four positive
    # windows. Delay the second model until the first reaches quorum.
    # Preserve all earlier windows, including those the first model rejected.
    hits=confirmed=processed=0
    pending=[]
    for start in range(0,len(windows),16):
        batch=features(windows[start:start+16])
        pending.append(batch)
        if hits<4:
            hits+=np.count_nonzero(logits(mixed,batch)>.85)
        processed+=len(batch)
        if hits+len(windows)-processed<4:return False
        if hits<4:continue
        for earlier in pending:
            confirmed+=np.count_nonzero(logits(double,earlier)>.94)
            if confirmed>=4:return True
        pending.clear()
    return False
