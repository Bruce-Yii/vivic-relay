from pathlib import Path
import numpy as np
import onnxruntime as ort
from stop_features import features

opt=ort.SessionOptions()
opt.intra_op_num_threads=1
model=ort.InferenceSession(str(Path(__file__).with_name('stop.onnx')),opt,providers=['CPUExecutionProvider'])
context=ort.InferenceSession(str(Path(__file__).with_name('stop-context.onnx')),opt,providers=['CPUExecutionProvider'])
causal=ort.InferenceSession(str(Path(__file__).with_name('stop-causal.onnx')),opt,providers=['CPUExecutionProvider'])
mixed=ort.InferenceSession(str(Path(__file__).with_name('stop-mixed.onnx')),opt,providers=['CPUExecutionProvider'])
streaming=ort.InferenceSession(str(Path(__file__).with_name('stop-streaming.onnx')),opt,providers=['CPUExecutionProvider'])
def probability(model,x):
    logits=model.run(None,{model.get_inputs()[0].name:x})[0][0]
    p=np.exp(logits-logits.max())
    return float(p[1]/sum(p))

def score(samples):
    x=features(samples.reshape(-1,12800).astype('float32'))
    # Reject meeting phrases which resemble a standalone stop command.
    meeting=probability(context,x)
    ordinary=min(probability(model,x),1.35*meeting)
    if ordinary>.90:return ordinary
    # Partial-word detection runs independently of transcription. Require
    # confirmation by a second network trained on complete mixed words.
    partial=probability(causal,x)
    if partial>.9:
        full=probability(mixed,x)
        if meeting>.5 and partial>.98 and full>.90:return 1.
        # A single-speaker veto needs stronger corroboration on a mixture.
        # The existing three-frame quorum applies to both paths.
        if full>.65:
            confirmed=probability(streaming,x)
            if meeting>.5 and confirmed>.95:return 1.
            if confirmed>.995 and full>.95 and partial>.95:return 1.
    return ordinary

def detect(stream):
    buf=np.zeros(12800,dtype='float32')
    hit=0
    lock=0
    clock=0
    while True:
        raw=stream.read(320)
        if len(raw)!=320:return
        clock+=10
        buf[:-160]=buf[160:]
        buf[-160:]=np.frombuffer(raw,'<i2')/32768
        if clock<lock:continue
        if np.mean(buf[-4800:]**2)<.00004:
            hit=0
            continue
        conf=score(buf)
        hit=((hit<<1)|int(conf>.90)) & 1023
        if hit.bit_count()>=3:
            yield clock
            lock=clock+1100
            hit=0

if __name__=='__main__':
    import sys
    print('ready',flush=True)
    for timestamp in detect(sys.stdin.buffer):print(timestamp,flush=True)

