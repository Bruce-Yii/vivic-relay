"""Train a small local STOP detector. Google Speech Commands, P. Warden, CC BY 4.0.
https://storage.googleapis.com/download.tensorflow.org/data/mini_speech_commands.zip
The six replay speakers and validation speakers are excluded by speaker ID.
"""
from pathlib import Path
import sys
causal="--causal" in sys.argv
streaming="--streaming" in sys.argv
residual="--residual" in sys.argv
guard=residual or "--paired-guard" in sys.argv
paired=guard or "--paired" in sys.argv
affirmative=paired or "--affirmative" in sys.argv
double="--double" in sys.argv
mixed=affirmative or streaming or causal or double or "--mixed" in sys.argv
context="--context" in sys.argv
import hashlib, io, zipfile
import numpy as np
import soundfile as sf
import torch
from torch import nn
from stop_features import features

seed=1771 if residual else 619 if guard else 617 if paired else 401 if affirmative else 307 if streaming else 71 if mixed else 47
torch.manual_seed(seed)
torch.set_num_threads(4)
rng=np.random.default_rng(seed)
root=Path(__file__).resolve().parents[1]
z=zipfile.ZipFile(root/'work/mini_speech_commands.zip')
groups=[[[],[],[]],[[],[],[]]]
for p in sorted(z.namelist()):
    if not p.startswith('mini_speech_commands/') or not p.endswith('.wav'):continue
    _,word,name=p.split('/')
    who=name.split('_')[0]
    if who in '004ae714 00f0204f 012c8314 b87bdb22 97f4c236 563aa4e6'.split():continue
    wav,sr=sf.read(io.BytesIO(z.read(p)),dtype='float32')
    wav=wav/max(1e-4,np.max(np.abs(wav)))
    active=np.flatnonzero(abs(wav)>.045)
    if not len(active):continue
    bucket=int(hashlib.sha1(who.encode()).hexdigest()[:4],16)%10
    if (streaming or affirmative) and bucket==0:continue
    test=bucket==(1 if streaming or affirmative else 0)
    groups[int(test)][{'stop':1,'yes':2}.get(word,0)].append(wav[active[0]:])
# Mix non-command meeting phrases as negatives, including acknowledgments.
from scipy.signal import resample_poly
neg=[]
for path in sorted((root/'work/relay-speech').glob('*.wav')):
    if path.stem.endswith('-7'):continue
    wav,rate=sf.read(path)
    neg.append(resample_poly(wav,16000,rate))
if (streaming or affirmative) and len(neg)!=14:
    raise SystemExit('Expected 14 meeting negatives. Prepare work/relay-speech with scripts/synthesize-relay.ps1.')
print([list(map(len,g)) for g in groups],flush=True)

def batch(g,n):
    x=np.zeros((n,12800),dtype='float32')
    y=rng.choice(3,n,p=[.38,.40,.22] if guard else [.2,.45,.35] if paired else [.46,.32,.22])
    def put(i,k,s,v):
        a=g[k][rng.integers(len(g[k]))]
        if s<0:a=a[-s:];s=0
        x[i,s:s+len(a)]+=v*a[:12800-s]
    for i,k in enumerate(y):
        start=rng.integers(0,5200)
        if affirmative:
            # One onset-aligned window. Separate an isolated Yes (2) from
            # Stop over Yes (1) and unrelated words or phrases (0).
            start=rng.integers(-640,480) if residual else rng.integers(-480,960)
            offset=(0,4240) if residual else (-320,4960)
            ratio=(.8,1.2) if residual else (.7,1.35)
            if guard and k==0 and rng.random()<(.90 if residual else .85):
                # Competing speech without a command is a hard negative.
                gain=rng.uniform(.28,.82)
                put(i,2,start,gain)
                put(i,0,start+rng.integers(*offset),gain*rng.uniform(*ratio))
            elif paired and k:
                # Train for two voices at comparable levels. Include quiet
                # tails, partially observed commands and small onset errors.
                gain=rng.uniform(.28,.82)
                put(i,2,start,gain)
                if k==1:put(i,1,start+rng.integers(*offset),gain*rng.uniform(*ratio))
            elif k==0 and rng.random()<.25:
                a=neg[rng.integers(len(neg))]
                t=rng.integers(0,max(1,len(a)-6400))
                x[i,:len(a[t:t+12800])]=a[t:t+12800]
            elif k==0:
                put(i,0,start,rng.uniform(.35,1.1))
                if rng.random()<.5:put(i,2,start+rng.integers(0,4000),.6)
            else:
                put(i,2,start,rng.uniform(.35,1.05))
                if k==1:put(i,1,start+rng.integers(-400,4800),rng.uniform(.35,1.05))
            cut=rng.integers(8960,16001) if residual else rng.integers(7680 if paired else 9600,14401)
            x[i,cut:]=0
            continue
        if streaming:
            # Classify the trailing PCM during an unfinished turn. Include
            # partial acknowledgments as negatives, not just whole words.
            positive=rng.random()<.35
            y[i]=int(positive)
            start=rng.integers(-600,8001)
            if not positive and rng.random()<.2:
                a=neg[rng.integers(len(neg))]
                t=rng.integers(-9000,max(1,len(a)-3200))
                if t<0:a=np.pad(a,(-t,0));t=0
                x[i,:len(a[t:t+12800])]=a[t:t+12800]
            else:
                put(i,1 if positive else (2 if rng.random()<.55 else 0),
                    start,rng.uniform(.35,1.15))
            if rng.random()<.8:
                put(i,2 if rng.random()<.75 else 0,
                    start+rng.integers(-4800,1400),rng.uniform(.3,1.1))
            continue
        if causal:
            # Teach the trailing window to recognize a partial word while
            # the other person is still talking. Randomize both onsets.
            y[i]=int(rng.random()<.44)
            start=rng.integers(2000,7700)
            if not y[i] and rng.random()<.22:
                a=neg[rng.integers(len(neg))]
                t=rng.integers(-7000,max(1,len(a)-3000))
                if t<0:a=np.pad(a,(-t,0));t=0
                x[i,:len(a[t:t+12800])]=a[t:t+12800]
            else:
                put(i,int(y[i]),start,rng.uniform(.45,1.15))
            if rng.random()<.83:
                put(i,2 if rng.random()<.8 else 0,start-rng.integers(-800,4801),rng.uniform(.35,1.2))
            continue
        if double:
            # Learn whether a second word is present under "yes". The
            # negative class includes another concurrent non-control word.
            y[i]=int(rng.random()<.5)
            start=rng.integers(0,2000)
            put(i,2,start,rng.uniform(.5,1.2))
            if y[i] or rng.random()<.36:
                put(i,int(y[i]),start+rng.integers(-400,4400),rng.uniform(.4,1.25))
            continue
        if mixed:
            # Train on overlapping, equally loud voices and hard negatives.
            # Keep entire speaker groups out of all training and augmentation.
            start=rng.integers(0,3400)
            if k!=1 and rng.random()<.19:
                a=neg[rng.integers(len(neg))]
                t=rng.integers(0,max(1,len(a)-12800))
                x[i,:len(a[t:t+12800])]=a[t:t+12800]
            else:
                put(i,k,start,rng.uniform(.55,1.15))
                if rng.random()<.69:
                    key=2 if rng.random()<.74 else 0
                    put(i,key,start-rng.integers(-1800,4001),rng.uniform(.28,1.12))
            continue
        if context and k==0 and g is groups[0] and rng.random()<.38:
            a=neg[rng.integers(len(neg))]
            t=rng.integers(-7000,len(a)-3000)
            if t<0:a=np.pad(a,(-t,0));t=0
            x[i,:len(a[t:t+12800])]=a[t:t+12800]*rng.uniform(.25,2)
            continue
        put(i,k,start,1)
        if rng.random()<.55:put(i,rng.choice([0,2],p=[.25,.75]),start-rng.integers(-1300,3600),rng.uniform(.1,1.2))
    if mixed:
        x=x.clip(-1,1)
        noise=(-6,-2.2) if residual else (-5,-1.7)
        gains=10**rng.uniform(*noise,size=(n,1))
        x+=rng.standard_normal(x.shape,dtype=np.float32)*gains
        if not affirmative:y=(y==1).astype('int64')
    else:x+=rng.normal(0,.002,x.shape).astype('float32')
    return torch.from_numpy(features(x)),torch.from_numpy(y)

if residual:
    class Residual(nn.Module):
        def __init__(self,c):
            super().__init__()
            self.layers=nn.Sequential(nn.Conv2d(c,c,3,padding=1,bias=False),nn.BatchNorm2d(c),nn.ReLU(),
                                      nn.Conv2d(c,c,3,padding=1,bias=False),nn.BatchNorm2d(c))
        def forward(self,x):
            return torch.relu(x+self.layers(x))
    def stage(a,b):
        return nn.Sequential(nn.Conv2d(a,b,3,stride=2,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU(),Residual(b))
    net=nn.Sequential(stage(1,24),stage(24,40),stage(40,64),Residual(64),
        nn.AvgPool2d((7,2)),nn.Flatten(),nn.Dropout(.12),nn.Linear(128,3))
else:
    net=nn.Sequential(nn.Conv2d(1,12,5,stride=2,padding=2),nn.BatchNorm2d(12),nn.ReLU(),
     nn.Conv2d(12,24,3,padding=1),nn.BatchNorm2d(24),nn.ReLU(),nn.MaxPool2d(2),
     nn.Conv2d(24,32,3,padding=1),nn.BatchNorm2d(32),nn.ReLU(),
     nn.Conv2d(32,48,3,padding=1),nn.BatchNorm2d(48),nn.ReLU(),
     nn.AvgPool2d((13,4),stride=(13,2)),nn.Flatten(),nn.Linear(144,3))
    if mixed:
        net=nn.Sequential(nn.Conv2d(1,20,5,stride=2,padding=2),nn.BatchNorm2d(20),nn.ReLU(),
            nn.Conv2d(20,32,3,padding=1),nn.BatchNorm2d(32),nn.ReLU(),nn.MaxPool2d(2),
            nn.Conv2d(32,48,3,padding=1),nn.BatchNorm2d(48),nn.ReLU(),
            nn.Conv2d(48,48,3,padding=1),nn.BatchNorm2d(48),nn.ReLU(),
            nn.Conv2d(48,64,3,padding=1),nn.BatchNorm2d(64),nn.ReLU(),
            nn.AvgPool2d((13,2)),nn.Flatten(),nn.Dropout(.15),nn.Linear(256,3 if affirmative else 2))
opt=torch.optim.AdamW(net.parameters(),lr=.002 if residual else .003)
val,targets=batch(groups[1],600)
last=1400 if mixed else 600
for step in range(last+1):
    net.train()
    x,y=batch(groups[0],64)
    loss=nn.functional.cross_entropy(net(x),y)
    opt.zero_grad()
    loss.backward()
    opt.step()
    if mixed and step in (750,1100):opt.param_groups[0]["lr"]*=.3
    if not context and not mixed and step==400:opt.param_groups[0]['lr']=.0007
    if step%100==0:
        net.eval()
        with torch.no_grad():
            p=net(val).softmax(1)[:,1]
            print(step, (p[targets==1]>.85).float().mean().item(),(p[targets!=1]>.85).float().mean().item(),flush=True)
        if affirmative:
            if step==last:
                filename='early-residual.onnx' if residual else 'paired-guard.onnx' if guard else 'paired.onnx' if paired else 'affirmative.onnx'
                torch.onnx.export(net,x[:1],str(root/'work'/filename),
                                  opset_version=17,dynamo=False,input_names=['features'])
        elif streaming and step==last:
            torch.onnx.export(net,x[:1],str(root/'work/stop-streaming.onnx'),
                              opset_version=17,dynamo=False,dynamic_axes={'pcm':{0:'batch'}},
                              input_names=['pcm'])
        elif not streaming and (step==last or (mixed and step in (600,1000))):
            torch.onnx.export(net,x[:1],str(root/'work'/(f'stop-causal-{step}.onnx' if causal else f'stop-double-{step}.onnx' if double else f'stop-mixed-{step}.onnx' if mixed else 'stop-context.onnx' if context else 'stop.onnx')),opset_version=17,dynamo=False)

