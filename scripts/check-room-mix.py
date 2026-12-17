"""Meeting desk replay. Google Speech Commands v0.02, Pete Warden, CC BY 4.0.
Source https://storage.googleapis.com/download.tensorflow.org/data/mini_speech_commands.zip
Local test mix only. No device access.
"""
import io
import zipfile
from pathlib import Path
from math import gcd
import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

work = Path(__file__).resolve().parents[1] / 'work'
z = zipfile.ZipFile(work/'mini_speech_commands.zip')
mix = np.zeros(16000*57)

def read(name):
    source = io.BytesIO(z.read('mini_speech_commands/'+name)) if '_nohash_' in name else work/name
    x, rate = sf.read(source)
    g = gcd(rate,16000)
    y = resample_poly(x,16000//g,rate//g)
    return y*.72/max(abs(y))

def add(start,x,gain=1):
    i = round(start*16000)
    mix[i:i+len(x)] += x*gain

def human(at,name,gain=1):
    x = read(name)
    # First 20ms frame with RMS above 0.01 after normalization.
    rms = np.sqrt(np.mean(x[:len(x)//320*320].reshape(-1,320)**2,axis=1))
    start = np.flatnonzero(rms>.01)[0]*320
    add(at,x[start:],gain)
    print(name,round(at*1000))

wake = read('relay-continuous/David-hey.wav')[12*16000:15*16000]
owner = read('relay-speech/David-4.wav')
echo = read('relay-echo.wav')
add(1,wake)
for delay,gain in [(0,.30),(.045,.09),(.140,.04)]:
    add(7+delay,echo,gain)
add(14,owner)
human(19,'stop/b87bdb22_nohash_1.wav')
add(22,wake)
add(30,owner)
yes = sorted(x.split('/',1)[1] for x in z.namelist() if x.startswith('mini_speech_commands/yes/') and x.endswith('.wav'))
human(34.85,yes[0],.35)
human(35,'stop/97f4c236_nohash_2.wav')
add(39,wake)
add(46,owner)
human(51,'stop/563aa4e6_nohash_2.wav')
sf.write(work/'room-mix.wav',np.clip(mix,-1,1),16000,subtype='PCM_16')
# Leave room for slow Jira answers so the three takeovers hit active speech.
# Keep the original fixture unmodified for baseline comparisons.
parts = np.split(mix, np.array([18,34,50])*16000)
extended = np.concatenate([parts[0], *[a for part in parts[1:] for a in (np.zeros(48000),part)]])
sf.write(work/'room-late.wav',np.clip(extended,-1,1),16000,subtype='PCM_16')
probe=np.zeros(12*16000)
for at,source in [(3.5,22),(6.5,40.85),(9.5,60)]:
    a,b=round(at*16000),round(source*16000)
    probe[a:a+16000]=extended[b:b+16000]
sf.write(work/'physical-test.wav',np.clip(probe,-1,1),16000,subtype='PCM_16')
