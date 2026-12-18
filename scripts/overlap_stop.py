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
def inspect_turn(audio, *, with_ends=False):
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
    ends=[]
    for start in range(0,min(last-3200,8000),640):
        for end in range(start+3840,min(last+1920,start+12800)+1,640):
            win=np.zeros(12800,dtype='float32')
            win[start-end:]=x[start:end]
            windows.append(win)
            ends.append(end)
    if not windows:return None
    batch=np.stack(windows)
    return (batch,np.asarray(ends)) if with_ends else batch


mixed=load(Path(__file__).with_name('stop-mixed.onnx'))
double=load(Path(__file__).with_name('stop-double.onnx'))
affirmative=load(Path(__file__).with_name('affirmative.onnx'))
guard=load(Path(__file__).with_name('paired-guard.onnx'))
paired=load(Path(__file__).with_name('paired.onnx'))

residual=load(Path(__file__).with_name('early-residual.onnx'))

def isolated_ack(audio):
    """Only release a speculative hold on a quiet, finished affirmative."""
    a=np.asarray(audio,dtype='float32')
    if not 10240<=a.size<=12800:return False
    # Six quiet 20 ms frames. A single quiet gap between words is insufficient.
    if not np.all(np.mean(a[-1920:].reshape(6,320)**2,axis=1)<(380/32768)**2):
        return False
    f=features(np.pad(a,(0,12800-len(a)))[None])
    strong=0
    for classifier in (guard,paired,affirmative,residual):
        logits=classifier.run(None,{'features':f})[0][0]
        scores=np.exp(logits-logits.max())
        solo=scores[2]/scores.sum()
        if not solo>.50:return False
        strong+=int(solo>=.80)
    return strong>=2

def possible_mixture(audio):
    """Gate an optional English probe, never a playback action."""
    x=np.asarray(audio,dtype='float32')
    if not 7680<=len(x)<=10240:return False
    f=features(np.pad(x,(0,12800-len(x)))[None])
    return logits(paired,f)[0]>.5

def late_mixture(audio):
    """Review only a newly emerging mixture, at a fixed input position.

    An English Yes does not identify the other speaker's word. A mixture
    already visible to the 640 ms probe stays on the normal review path.
    """
    if len(audio)!=14720:return False
    return (affirmative_kind(audio[:-2560]) is None and
            affirmative_kind(audio,review=True)=='corroborated')

def affirmative_kind(audio, *, review=False):
    """Classify one aligned turn without letting many shifted windows outvote it."""
    x=np.asarray(audio,dtype='float32')
    if x.size<9600:return None
    onset=np.flatnonzero(abs(x)>max(.008,.05*np.max(abs(x))))
    if not onset.size:return None
    x=x[onset[0]:onset[0]+12800]
    if len(x)<9600:return None
    window=np.pad(x,(0,12800-len(x)))
    f=features(window[None])
    raw=affirmative.run(None,{'features':f})[0][0]
    p=np.exp(raw-raw.max())
    p/=p.sum()
    if review:
        other=logits(paired,f)[0]
        if p[1]<.25 and other<.1:return 'reject'
        if p[1]>.90 and other>.90 and len(x)==12800:
            # A clip that ASR calls Yes can hide a second voice. Require two
            # aligned classifiers on consecutive prefixes and a majority
            # mixture score from the competing-word model on the full turn.
            prior=features(np.pad(x[:-1280],(0,1280))[None])
            if (logits(guard,f)[0]>.5 and logits(affirmative,prior)[0]>.9
                    and logits(paired,prior)[0]>.9):
                return 'corroborated'
    if p[1]>.90:return 'mixed'
    if p[2]>(.90 if len(x)<=10240 else .95):return 'solo'
    return None

def overlap_stop(text,audio):
    if not re.fullmatch(r'(?:yes|yeah)[,.!?]*',text.strip(),re.I):return False
    kind=affirmative_kind(audio,review=True)
    if kind in ('solo','reject'):return False
    if kind=='corroborated':return True
    crops=inspect_turn(audio,with_ends=True)
    if crops is None:return False
    windows,ends=crops
    # Require agreement on the SAME crops. A positive onset-aligned turn
    # can corroborate a crop classifier but cannot cancel playback alone.
    joint=strong=0
    # Different left crops of one endpoint repeat the same speech evidence.
    joint_ends=set()
    for start in range(0,len(windows),16):
        batch=features(windows[start:start+16])
        first=logits(mixed,batch)>.85
        if not first.any() and kind!='mixed':continue
        second=logits(double,batch)>.94
        aligned=first & second
        joint+=np.count_nonzero(aligned)
        joint_ends.update(ends[start:start+16][aligned])
        strong+=np.count_nonzero(second)
        if (joint>=4 and len(joint_ends)>=2) or (kind=='mixed' and strong>=4):return True
    return False
