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
guard=ort.InferenceSession(str(Path(__file__).with_name('paired-guard.onnx')),opt,providers=['CPUExecutionProvider'])
paired=ort.InferenceSession(str(Path(__file__).with_name('paired.onnx')),opt,providers=['CPUExecutionProvider'])
residual=ort.InferenceSession(str(Path(__file__).with_name('early-residual.onnx')),opt,providers=['CPUExecutionProvider'])
affirmative=ort.InferenceSession(str(Path(__file__).with_name('affirmative.onnx')),opt,providers=['CPUExecutionProvider'])
words=ort.InferenceSession(str(Path(__file__).with_name('competing-words.onnx')),opt,providers=['CPUExecutionProvider'])


def competing_word(x,threshold=.80):
    """Yes and Stop are classes 0 and 1. Require one specific alternative."""
    logits=words.run(None,{'features':x})[0][0]
    p=np.exp(logits-logits.max())
    label=int(np.argmax(p))
    return label if label>=2 and p[label]>threshold*p.sum() else None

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
        # A competing word can fool both partial and full classifiers.
        # Veto only their fallback when both paired models disagree.
        if full>.65 and probability(paired,x)<.1 and probability(guard,x)<.25:
            return ordinary
        if meeting>.5 and partial>.98 and full>.90:return 1.
        # A single-speaker veto needs stronger corroboration on a mixture.
        # The existing three-frame quorum applies to both paths.
        if full>.65:
            confirmed=probability(streaming,x)
            if meeting>.5 and confirmed>.95:return 1.
            if confirmed>.995 and full>.95 and partial>.95:return 1.
    return ordinary

EARLY_CONSENSUS = 8
LATE_CONSENSUS = 16
WORD_CONSENSUS = 32
DENSE_CONSENSUS = 64


def word_supported(predict):
    return predict(words)>.90 and predict(mixed)>.90


def late_prefix_matches(window):
    """Require a sustained word ending and overlap at the same onset."""
    prefix=window.copy()
    prefix[720*16:]=0
    if probability(mixed,features(prefix[None]))<=.50:
        return False
    prefix[480*16:]=0
    x=features(prefix[None])
    # Only recover a word emerging after the competing voice. Sustained
    # support from the start belongs to the adjacent-prefix paths.
    return (probability(paired,x)>.70 and probability(residual,x)>.95
            and probability(mixed,x)<=.50)


def earlier_prefix_matches(window):
    """Recheck the same onset without the last 80 ms, never a shifted word."""
    prefix=window.copy()
    prefix[400*16:]=0
    x=features(prefix[None])
    return (probability(residual,x)>.98 and probability(paired,x)>.60
            and probability(affirmative,x)>.60)


def mixed_prefix(buf,age):
    # Keep corroboration paths separate so a changing majority cannot count
    # as two consecutive confirmations. Only samples already heard are used.
    window=np.zeros(12800,dtype='float32')
    window[:age*16]=buf[-age*16:]
    x=features(window[None])
    g=probability(guard,x)
    p=probability(paired,x)
    votes=int(g>.90 and p>.90)
    if max(g,p)<=.50:return votes
    # Votes on the same feature tensor can share predictions. Crops
    # from a different age or onset always get their own computation.
    scores={}
    def predict(net):
        if net not in scores:
            scores[net]=probability(net,x)
        return scores[net]

    r=probability(residual,x)
    # A late second voice may be weak in the paired classifier. Require
    # the same three independent votes at two adjacent aligned endpoints.
    if age>=560 and r>.90 and word_supported(predict):
        votes|=WORD_CONSENSUS
    if (age==800 and r>.95 and g>.70 and predict(mixed)>.50
            and late_prefix_matches(window)):
        votes|=LATE_CONSENSUS
    if r>.98:
        votes|=2
        if (age==480 and p>.80 and predict(affirmative)>.90
                and earlier_prefix_matches(window)):
            votes|=EARLY_CONSENSUS
    if r>.80 and g>.50 and p>.90 and predict(affirmative)>.90:
        # A sustained Yes can look like overlapping voices on adjacent
        # prefixes. Veto this fallback if both word detectors reject Stop.
        # Keep independent high-confidence paths and their timing intact.
        if predict(mixed)>=.10 or predict(streaming)>=.10:
            votes|=4
    # When the full-word models lag, require four strong votes on
    # BOTH prefixes and independent mixed and streaming support at 560.
    if (age in (480,560) and p>.90 and r>.90 and predict(words)>.90
            and predict(affirmative)>.90 and (age==480 or
            (predict(mixed)>.50 and predict(streaming)>.50))):
        votes|=DENSE_CONSENSUS
    return votes


def reject_competitor(buf,age,complete):
    """Review only an actual candidate. Never veto from an earlier onset."""
    def live_window():
        audio=np.zeros_like(buf)
        audio[-age*16:]=buf[-age*16:]
        return audio

    # A rolling fallback may fire on only the first syllable. Defer a
    # weak fragment until the next quorum, without delaying a clear Stop.
    if 0<age<400:
        live=features(live_window()[None])
        return (probability(model,live)<.90 and probability(words,live)<.20
                and probability(residual,live)<.80)
    if not 480<=age<1600:
        return False
    if age<=800:
        window=np.zeros_like(buf)
        window[:age*16]=buf[-age*16:]
    elif complete is not None:
        window=complete
    else:
        return False
    x=features(window[None])
    # A sustained alternative has stronger evidence than a single vote.
    # Check only aligned prefixes and keep an independently supported Stop.
    rival=competing_word(x,2/3 if 560<=age<=800 else .80)
    if rival is None:
        # Compare right-aligned audio when left alignment is ambiguous.
        # Check a live alternative only if the overlap evidence is weak.
        if not 560<=age<800:return False
        prior=live_window()
        live=features(prior[None])
        alternative=competing_word(live)
        if alternative is None or probability(residual,live)>=.50:return False
        prior[-320:]=0
        return competing_word(features(prior[None]))==alternative
    strong=probability(residual,x)>.98
    if 560<=age<=800:
        if strong and probability(streaming,x)>.50:
            # At the word ending distinguish a stable competing word from
            # one transient alternative. Use only the same onset.
            if age<720 or competing_word(x,.90)!=rival:return False
            prior=window.copy()
            prior[(age-80)*16:]=0
            return competing_word(features(prior[None]),.90)==rival
        if not strong and competing_word(x)==rival:return True
        prior=window.copy()
        prior[(age-80)*16:]=0
        return competing_word(features(prior[None]),2/3)==rival
    if strong:
        # A delayed retry must still agree with the live crop. A later
        # speaker cannot be vetoed by the frozen 800 ms window alone.
        if age<=800 or competing_word(x,.90)!=rival:return False
        prior=window.copy()
        prior[720*16:]=0
        return (competing_word(features(prior[None]),.90)==rival
                and competing_word(features(buf[None]))==rival)
    # Once the first window has slid, require that same word to be
    # the majority prediction on fresh audio too.
    return age<=800 or competing_word(features(buf[None]),.50)==rival

def ending_overlap(buf):
    """Use the completed onset window when the second voice emerges late."""
    x=features(buf[None])
    if (probability(words,x)<=.90 or probability(paired,x)<=.90
            or probability(mixed,x)<=.80):
        return False
    prior=buf.copy()
    prior[720*16:]=0
    return probability(words,features(prior[None]))>.90


def subframe_ending(buf):
    """Retry the ending at the first active sample in the onset frame only."""
    active=np.flatnonzero(abs(buf[:160])>.01)
    if not active.size or not active[0]:
        return False
    # Fill only the unheard fraction of the last frame with silence. Never
    # wrap the lead-in around, borrow the next frame or shift the event time.
    offset=active[0]
    aligned=np.zeros_like(buf)
    aligned[:-offset]=buf[offset:]
    return ending_overlap(aligned) and not reject_competitor(aligned,800,aligned)


def early_overlap(buf):
    """Allow an early stop only for a stable mixture with a clear word identity."""
    window=np.zeros(12800,dtype='float32')
    window[:6400]=buf[-6400:]
    for end in (6400,5120):
        window[end:]=0
        x=features(window[None])
        if end==6400 and probability(words,x)<=.90:
            return False
        if not all(probability(net,x)>.90 for net in (paired,residual,affirmative)):
            return False
    return True


def finished_stop(buf):
    """Check a completed short word once at 480 ms, after quiet audio."""
    # Four quiet 20 ms frames rule out a transient dip in ongoing speech.
    if not np.all(np.mean(buf[-1280:].reshape(4,320)**2,axis=1)<.0001):
        return False
    window=np.zeros(12800,dtype='float32')
    # Align to the first active sample within the onset frame. The stream
    # can split the first consonant across adjacent 10 ms blocks.
    clip=buf[-7840:]
    active=np.flatnonzero(abs(clip[:320])>.01)
    if not active.size:
        return False
    word=clip[active[0]:]
    window[:len(word)]=word
    x=features(window[None])
    return (probability(words,x)>.80 and probability(mixed,x)>.95
            and probability(streaming,x)>.95 and probability(guard,x)>.95
            and probability(residual,x)>.95)


def uncertain_overlap(buf):
    """Veto automatic resume only. Never emit a stop from this lower-confidence path."""
    # Check the first two prefixes before the earliest 640 ms soft release.
    # A single strong window or two different speakers in adjacent turns
    # must not create a vote. Both crops have exactly the same onset.
    prefix = np.zeros(12800,dtype='float32')
    corroborated = False
    for age in (480,560):
        prefix[:age*16] = buf[-560*16:][:age*16]
        x = features(prefix[None])
        if probability(residual,x) <= .60:
            return False
        if not corroborated:
            corroborated = probability(paired,x) > .60 or probability(guard,x) > .60
    return corroborated


def weak_lead(buf):
    """Check for a soft rising onset already in progress before the energy gate."""
    levels=np.mean(buf[:3840].reshape(24,160)**2,axis=1)
    active=np.flatnonzero(levels>.0025**2)
    if (len(active)<16 or levels.max()>.01**2 or
            levels[-8:].mean()<=1.5*levels[:8].mean()):
        return False
    # A shifted window that excludes the initial syllable can look like
    # two voices. Require both earlier prefixes to disagree before relying
    # on the ordinary transcript decision. Never override a detected Stop.
    start=active[0]*160
    window=np.zeros(12800,dtype='float32')
    for end in (480*16,560*16):
        window[:end]=buf[start:start+end]
        x=features(window[None])
        if probability(residual,x)>.60 or probability(paired,x)>.50:
            return False
    return True


def interrupted_ack(buf):
    """A sharp level change under continuing speech makes automatic release unsafe."""
    # Look for a 20 dB drop between adjacent 20 ms windows near a loud
    # syllable. Require a sustained tail within 24 dB of the peak frame
    # across the next 80 ms, with a small absolute noise floor.
    # The edge need not fall on a frame boundary. Use float64 for subtraction.
    clip=buf[-560*16:]
    energy=np.r_[0.,np.cumsum(clip.astype('float64')**2)]
    frames=energy[320:]-energy[:-320]
    before=frames[:-1280]
    after=frames[320:-960]
    edges=np.flatnonzero((before>=frames.max()*.25) & (before>100*after))
    if not edges.size:
        return False
    # Sustained foreground, not a faint decay or an isolated click.
    tail=frames[edges[:,None]+np.arange(320,1281,320)]
    if not np.any(np.all(tail>max(320*.0025**2,frames.max()/256),axis=1)):
        return False
    # A level drop by itself is not proof of an interruption. Require
    # mixture support above chance on both aligned prefixes. Never cancel.
    window=np.zeros(12800,dtype='float32')
    for end in (480*16,560*16):
        window[:end]=clip[:end]
        if probability(paired,features(window[None]))<=1/3:
            return False
    return True


def detect(stream, on_uncertain=None):
    buf=np.zeros(12800,dtype='float32')
    hit=0
    lock=0
    last_trigger=None
    clock=0
    onset=None
    complete=None
    last_voice=0
    previous=False
    while True:
        raw=stream.read(320)
        if len(raw)!=320:return
        clock+=10
        buf[:-160]=buf[160:]
        buf[-160:]=np.frombuffer(raw,'<i2')/32768
        if np.mean(buf[-160:]**2)>.0001:
            if onset is None or clock-last_voice>300:
                onset=clock-10
                # A fresh voiced turn after 300 ms of quiet can contain
                # another Stop. Do not let the first word vote a second time.
                if last_trigger is not None and onset-max(last_voice,last_trigger)>=300:
                    # Keep the quiet lead-in, including a soft consonant
                    # straddling the first above-threshold 10 ms frame.
                    buf[:-(4800+160)]=0
                    hit=lock=0
                    last_trigger=None
                complete=None
                previous=False
            last_voice=clock
        if clock<lock:continue
        if np.mean(buf[-4800:]**2)<.00004:
            hit=0
            continue
        age=clock-onset if onset is not None else 0
        if age==800:
            complete=buf.copy()
        confirmed=age==400 and early_overlap(buf)
        if age in (480,560,640,720,800):
            current=mixed_prefix(buf,age)
            confirmed=(bool(previous & current & (7 | WORD_CONSENSUS | DENSE_CONSENSUS))
                       or (age==480 and bool(current & EARLY_CONSENSUS))
                       or (age==800 and bool(current & LATE_CONSENSUS)))
            if age==480 and not confirmed:
                confirmed=finished_stop(buf)
            if age==800 and not confirmed:
                confirmed=ending_overlap(buf) or subframe_ending(buf)
            previous=current
        if on_uncertain and age==560 and not confirmed:
            if (uncertain_overlap(buf) and not weak_lead(buf)) or interrupted_ack(buf):
                on_uncertain(onset,clock)
        conf=score(buf)
        hit=((hit<<1)|int(conf>.90)) & 1023
        if confirmed or hit.bit_count()>=3:
            if reject_competitor(buf,age,complete):
                hit=0
                continue
            yield clock
            last_trigger=clock
            lock=clock+1100
            hit=0

if __name__=='__main__':
    import sys
    print('ready',flush=True)
    def hold(start,end):
        print('hold',start,end,flush=True)
    for timestamp in detect(sys.stdin.buffer,hold if '--guard-resume' in sys.argv else None):
        print(timestamp,flush=True)

