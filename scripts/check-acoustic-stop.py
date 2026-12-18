"""Short opt-in acoustic endpoint test. Only numerical diagnostics leave RAM."""
from pathlib import Path
import sys,time,subprocess,threading
import numpy as np
from scipy.signal import butter,sosfilt,correlate
from wasapi_capture import collect,output_muted

root=Path(__file__).resolve().parents[1]
sr=48000
voice=np.frombuffer(subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(root/'src/forge-app/resources/relay/audio/app.mp3'),'-ar','48000','-ac','1','-f','f32le','pipe:1']),'<f4')
noise=sosfilt(butter(4,[600,4900],fs=sr,btype='bandpass',output='sos'),np.random.default_rng(235).normal(size=len(voice)))
source=np.clip(.45*voice+.065*noise/noise.std(),-.42,.42)
source[:480]*=np.linspace(0,1,480)
def analyze(blocks,events):
    if not blocks:
        print('no capture blocks')
        return []
    results=[]
    samples=np.concatenate([b[1] for b in blocks])
    index=np.cumsum([0]+[len(b[1]) for b in blocks[:-1]])
    stamps=np.array([b[0] for b in blocks])
    if not np.all(np.isfinite(stamps)) or not np.all(np.diff(stamps)>0):
        print('invalid capture clock')
        return []
    origin=np.median(stamps-index/sr)
    jitter=np.percentile(abs(stamps-index/sr-origin),99)*1000
    print('timestamp spread ms',round(jitter,2),'errors',sum(bool(b[2]&4) for b in blocks))
    for start,stop,count in events:
        # Search only for our own waveform. Validate its last 300ms separately.
        base=round((start-origin)*sr)
        # Search beyond the 500 ms target so a slow device is recorded as
        # slow. The playback script leaves 1050 ms between probes.
        horizon=43200
        offset=round((stop-origin)*sr)
        limit=max(base+count,offset)+horizon
        if (base<24000 or not 14400<=count<=len(source) or
                offset<base+24000 or limit>len(samples)):
            print('incomplete capture',round((start-origin)*1000));continue
        if any((b[2]&5 or abs(b[0]-i/sr-origin)>.010) and
               i<limit and i+len(b[1])>base-24000 for i,b in zip(index,blocks)):
            print('capture discontinuity or invalid clock');continue
        if not np.isfinite(samples[base-24000:limit]).all():
            print('invalid capture samples');continue
        ref=source[:count]
        seg=samples[base:base+count+horizon]
        match=correlate(seg,ref,mode='valid',method='fft')
        lag=np.argmax(abs(match))
        peak=abs(match[lag])/(np.std(match)+1e-15)
        # Verify timing with an independent section at the cutoff.
        tail=correlate(seg[count-14400:],ref[-14400:],mode='valid',method='fft')
        lag2=np.argmax(abs(tail))
        tailpeak=abs(tail[lag2])/(np.std(tail)+1e-15)
        end=base+count+lag2
        endpoint=1000*(origin+end/sr-stop)
        print('match sigma',round(peak,1),round(tailpeak,1),'lags ms',round(lag/48,1),round(lag2/48,1),'endpoint ms',round(endpoint,1))
        # Separate audible energy reaching 20% of active RMS or twice floor.
        def rms(a):return np.sqrt(np.mean(np.square(a),axis=-1))
        ambient=rms(samples[base-24000:base-2400])
        y=samples[offset-24000:offset+horizon]
        envelope=rms(y.reshape(-1,480))
        active=np.median(envelope[10:48])
        db=20*np.log10((active+1e-12)/(ambient+1e-12))
        threshold=max(active*.2,ambient*2)
        print('contrast dB',round(db,1),'active dBFS',round(20*np.log10(active+1e-12),1))
        if min(peak,tailpeak)<8 or abs(lag2-lag)>480 or jitter>10 or not 0<endpoint<horizon/48:
            print('no reliable matched endpoint');continue
        if db<10 or np.mean(envelope[40:50]>threshold)<.7:
            print('matched endpoint only');continue
        # A gap of 60 ms can precede a late reflection. Require the entire
        # remaining observation to stay quiet for at least 60 ms. Background
        # bursts can only delay this bound, never shorten the matched path.
        loud=np.flatnonzero(envelope[50:]>=threshold)
        first=max(int(np.ceil(endpoint/10)),int(loud[-1])+1 if loud.size else 0)
        result=10*first if first+6<=len(envelope)-50 else None
        print('sustained mic quiet ms',result)
        if result is not None:results.append((round(float(endpoint),1),result))
    return results
def test():
    n=sr*2
    def trial(ms,flag=0,*,reflection=False,burst=None,clock=0):
        fake=np.zeros(sr*4)
        if ms is not None:
            start=sr+48*ms
            fake[start:start+n]=source[:n]
            if reflection:
                fake[start+n+4800:start+n+12000]=.65*source[n-7200:n]
            if burst is not None:
                begin=3*sr+48*burst
                fake[begin:begin+960]=.15
        return analyze([(i/sr+(clock if i==2*sr else 0),fake[i:i+480],flag if i==2*sr else 0)
                        for i in range(0,len(fake),480)],[(1.,3.,n)])
    for ms in (30,650):
        result=trial(ms)
        assert len(result)==1 and abs(result[0][0]-ms)<1 and ms<=result[0][1]<=ms+10
    assert not trial(None) and not trial(30,1) and not trial(30,4)
    assert trial(30,reflection=True)==[(30.,280)]
    assert trial(30,burst=430)==[(30.,450)]
    assert not trial(30,burst=860)
    assert not trial(30,clock=.023) and not trial(30,clock=float('nan'))
    print('Synthetic endpoint checks passed. No device used.')
if '--selftest' in sys.argv:test();raise SystemExit()
if '--consent' not in sys.argv:raise SystemExit('Explicit permission required')
if output_muted():raise SystemExit('Default output muted. No capture started.')
sys.path.insert(0,str(root/'work/relay-mic'))
import sounddevice as sd
blocks=[];events=[];ready=threading.Event();done=threading.Event()
def listen():
    try:collect(ready,done,blocks)
    except OSError as e:
        print(e,flush=True)
        if ready.is_set():return
        collect(ready,done,blocks,raw=False)
pos=None
output_lock=threading.Lock()
output_faults=[]
def play(out,n,clock,status):
    global pos
    out.fill(0)
    with output_lock:
        if status:output_faults.append(str(status))
        if pos is not None and pos+n<=len(source):
            out[:]=source[pos:pos+n,None]
            pos+=n
# The mute check applies to the default output. Never redirect this test
# to a different speaker simply because it has a familiar device name.
device=next((h['default_output_device'] for h in sd.query_hostapis()
             if h['name']=='Windows WASAPI'),-1)
if device<0 or '扬声器 (Realtek' not in sd.query_devices(device)['name']:
    raise SystemExit('Expected the default Realtek speaker. No capture started.')
with sd.OutputStream(device=device,channels=2,blocksize=480,samplerate=sr,latency='low',callback=play):
    thread=threading.Thread(target=listen,daemon=True)
    thread.start()
    try:
        if ready.wait(2):
            time.sleep(1)
            for _ in range(3):
                with output_lock:
                    start=time.perf_counter()
                    pos=0
                time.sleep(1.8)
                with output_lock:
                    count=pos
                    pos=None
                    stopped=time.perf_counter()
                events.append((start,stopped,count))
                time.sleep(1.05)
    finally:
        done.set()
        thread.join(1)
print('closed',len(blocks),flush=True)
if output_faults:raise SystemExit('Playback timing fault: '+output_faults[0])
valid=analyze(blocks,events)
print('valid output measurements',len(valid),'of 3')
if len(valid)!=3:raise SystemExit('Insufficient acoustic evidence')
