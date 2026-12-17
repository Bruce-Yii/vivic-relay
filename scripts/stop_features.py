import numpy as np
from scipy.fft import rfft
bins=700*(np.geomspace(1+65/700,1+7750/700,34)-1)
freq=np.arange(257)*16000/512
filters=np.maximum(0,np.minimum((freq[:,None]-bins[:-2])/(bins[1:-1]-bins[:-2]),
                               (bins[2:]-freq[:,None])/(bins[2:]-bins[1:-1]))).astype('float32')
window=np.hanning(400).astype('float32')
def features(x):
    frames=np.lib.stride_tricks.sliding_window_view(x,400,axis=-1)[:,::240]
    m=np.abs(rfft(frames*window,512))@filters
    log=np.log(.0001+m)
    return ((log-log.mean((1,2),keepdims=True))/(log.std((1,2),keepdims=True)+1e-4))[:,None]
