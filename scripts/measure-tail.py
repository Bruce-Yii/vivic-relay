"""Measure only the short test sweep. No saved input or external services."""
import sys,time,threading,subprocess
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'work/relay-mic'))
import sounddevice as sd

if '--consent' not in sys.argv and '--selftest' not in sys.argv:raise SystemExit('explicit consent required')
devices=sd.query_devices()
def find(text):
    return next(i for i,d in enumerate(devices) if sd.query_hostapis(d['hostapi'])['name']=='Windows WASAPI' and text in d['name'])
mic=find('麦克风阵列')
outdev=find('扬声器 (Realtek')
mix=find('立体声混音 (Realtek')
samples={'mic':[], 'realtek':[]}
def collect(kind):
    def callback(x,n,t,status):
        samples[kind].append((time.time()*1000-(t.currentTime-t.inputBufferAdcTime)*1000,x[:,0].copy()))
    return callback
voice=Path(__file__).resolve().parents[1]/'src/forge-app/resources/relay/audio/app.mp3'
raw=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(voice),'-ar','48000','-ac','1','-f','f32le','pipe:1'])
signal=np.frombuffer(raw,'<f4')*.6
# 20ms periodic sweep, mixed into the utterance until audio stops.
t=np.arange(960)/48000
pilot=np.sin(2*np.pi*(600*t+110000*t*t))
signal+=.075*np.resize(pilot,len(signal))
pos=None
def speaker(out,n,t,status):
    global pos
    start=pos
    out.fill(0)
    if start is not None and start+n<=len(signal):
        out[:]=signal[start:start+n,None]
        if pos==start:pos+=n
stops=[]
def read():
    global pos
    for line in sys.stdin:
        phase,stamp=line.split()
        if phase=='native':pos=0
        if phase=='paused':
            stops.append((float(stamp),pos is not None))
            pos=None
        if phase=='cancelled':pos=None
def analyze(blocks,stop):
    ts=np.array([t for t,_ in blocks])-stop
    a=np.array([v for _,v in blocks])
    windows=np.hstack([a[:-1],a[1:]])
    corr=np.fft.irfft(np.fft.rfft(windows)*np.conj(np.fft.rfft(pilot)),axis=1)/480
    amps=np.max(abs(corr),axis=1)
    mid=ts[1:]
    b=(mid>-1900)&(mid<-1600)
    live=(mid>-720)&(mid<-70)
    base=np.percentile(amps[b],85)
    active=np.median(amps[live])
    snr=20*np.log10((active+1e-10)/(base+1e-10))
    print('contrast dB',round(snr,1),'level',round(20*np.log10(active+1e-10),1),'step',round(np.median(np.diff(ts)),2))
    if snr<10:return print('inconclusive')
    loud=amps>max(active*.20,base*2)
    if loud[(mid>-150)&(mid<0)].mean()<.7:return print('unstable')
    for i in np.flatnonzero((mid>=0)&(mid<950)):
        if not loud[i:i+6].any():return print('tail ms',round(mid[i],1))
    print('no endpoint')
if '--selftest' in sys.argv:
    fake=np.zeros(48000*4)
    fake[24000:97440]=signal[:73440]
    analyze([(i*10.,v) for i,v in enumerate(fake.reshape(-1,480))],2000)
    raise SystemExit()
with sd.OutputStream(device=outdev,samplerate=48000,channels=2,blocksize=480,latency='low',callback=speaker),sd.InputStream(device=mix,channels=2,blocksize=480,samplerate=48000,latency='low',callback=collect('realtek')),sd.InputStream(device=mic,channels=1,blocksize=480,samplerate=48000,latency='low',callback=collect('mic')):
    threading.Thread(target=read,daemon=True).start()
    time.sleep(11.8)
print('inputs closed',flush=True)
for stop,native in stops:
    print('native' if native else 'browser')
    for key,blocks in samples.items():
        print(key,len(blocks))
        if blocks:analyze(blocks,stop)
