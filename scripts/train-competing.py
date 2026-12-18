"""Train an independent competing-word verifier. Requires both Speech Commands
archives documented in RELAY-SPEECH-TEST.md. Never loads their test audio.
"""
import hashlib
import io
from pathlib import Path
import runpy
import tarfile
import zipfile
import numpy as np
import soundfile as sf
import torch
from torch import nn
from stop_features import features

work=Path(__file__).resolve().parents[1]/'work'
data=runpy.run_path(str(Path(__file__).with_name('check-new-speakers.py')))
data['verify_archive']()
with tarfile.open(data['ARCHIVE'],'r|gz') as archive:
    excluded={data['identify'](p.name) for p in archive if p.name.endswith('.wav')}
excluded.update('004ae714 00f0204f 012c8314 b87bdb22 97f4c236 563aa4e6'.split())
labels=('yes','stop',*data['COMPETING'])
groups=[[[] for _ in labels] for _ in range(2)]
with zipfile.ZipFile(work/'mini_speech_commands.zip') as archive:
    for name in sorted(archive.namelist()):
        if not name.startswith('mini_speech_commands/') or not name.endswith('.wav'):
            continue
        who=data['identify'](name)
        bucket=int(hashlib.sha1(who.encode()).hexdigest()[:4],16)%10
        if who in excluded or bucket==0:
            continue
        wave,rate=sf.read(io.BytesIO(archive.read(name)),dtype='float32')
        assert rate==16000
        wave/=max(1e-5,np.max(abs(wave)))
        active=np.flatnonzero(abs(wave)>.04)
        if active.size:
            groups[int(bucket==1)][labels.index(Path(name).parent.name)].append(wave[active[0]:])
print(labels,[[len(k) for k in g] for g in groups],flush=True)

torch.set_num_threads(4)
torch.manual_seed(7109)
rng=np.random.default_rng(7109)


def batch(group,n):
    audio=np.zeros((n,12800),dtype='float32')
    classes=rng.choice(8,n,p=[.10,.24,.11,.11,.11,.11,.11,.11])
    def mix(row,label,start,gain):
        pool=group[label]
        clip=pool[rng.integers(len(pool))]
        if start<0:
            clip=clip[-start:]
            start=0
        row[start:start+len(clip)]+=clip[:12800-start]*gain
    for row,label in zip(audio,classes):
        start=rng.integers(-640,640)
        gain=rng.uniform(.15,.79)
        if label and rng.random()<.85:
            mix(row,0,start,gain)
            start+=rng.integers(0,4241)
            gain*=rng.uniform(.72,1.38)
        mix(row,label,start,gain)
        row[rng.integers(max(start+4800,7680),16001):]=0
    np.clip(audio,-1,1,out=audio)
    audio+=rng.standard_normal(audio.shape,dtype=np.float32)*10**rng.uniform(-7,-2.3,(n,1))
    return torch.from_numpy(features(audio)),torch.from_numpy(classes).long()


def stage(a,b):
    return nn.Sequential(nn.Conv2d(a,b,3,stride=2,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU(),
                         nn.Conv2d(b,b,3,padding=1,bias=False),nn.BatchNorm2d(b),nn.ReLU())


net=nn.Sequential(stage(1,24),stage(24,48),stage(48,80),nn.AvgPool2d((7,2)),
                  nn.Flatten(),nn.Dropout(.15),nn.Linear(160,len(labels)))
opt=torch.optim.AdamW(net.parameters(),lr=.002)
duration=2400
schedule=torch.optim.lr_scheduler.OneCycleLR(opt,.003,duration,pct_start=.10)
val,target=batch(groups[1],640)
for step in range(1,duration+1):
    net.train()
    x,y=batch(groups[0],64)
    loss=nn.functional.cross_entropy(net(x),y)
    opt.zero_grad()
    loss.backward()
    opt.step()
    schedule.step()
    if step%200==0:
        net.eval()
        with torch.no_grad():
            pred=net(val).softmax(1)
            print(step,'accuracy',float((pred.argmax(1)==target).float().mean()),
                  'Stop recall',float((pred[target==1,1]>.5).float().mean()),flush=True)
net.eval()
torch.onnx.export(net,x[:1],str(work/'competing-words.onnx'),opset_version=17,
                  dynamo=False,input_names=['features'])
