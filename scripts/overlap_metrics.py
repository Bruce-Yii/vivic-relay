"""Latency and accuracy metrics for paired speech replays."""
from statistics import median

def match_control_leads(cases):
    """Preserve the mixed PCM and replay its Yes partner at the same offset."""
    import numpy as np
    audio=np.asarray(cases)
    if (audio.ndim!=2 or audio.shape[1]!=48000 or not len(audio) or len(audio)%2
            or not np.isfinite(audio).all() or np.max(abs(audio))>1):
        raise ValueError('Expected unclipped three-second pairs')
    mixed,controls=np.split(audio,2)
    result=list(mixed)
    for i,(pair,voice) in enumerate(zip(mixed,controls)):
        lead=800*(i%5+1)
        if np.any(voice[:6400]) or not voice[6400]:
            raise ValueError('Expected the isolated Yes at 400 ms')
        shifted=np.pad(voice[lead:],(0,lead))
        delta=np.flatnonzero((pair*32767).astype('<i2')!=(shifted*32767).astype('<i2'))
        if not len(delta) or delta[0]!=6400:
            raise ValueError('Paired PCM must first differ at 400 ms')
        result.append(shifted)
    return result


def passes_replay(*cohorts):
    """Apply the speech gate to pooled first hits without averaging percentiles."""
    if any(s['missed'] or s['duplicates'] or s['false_hits'] or s['premature']
           for s in cohorts):
        return False
    values = [v for s in cohorts for v in s['latencies']]
    return bool(values) and median(values) <= 500 and nearest_rank(values, 95) <= 900

def replay_summary(*cohorts):
    """Report first-hit latency with the full denominator and gate verdict."""
    values=[v for s in cohorts for v in s['latencies']]
    missed=sum(len(s['missed']) for s in cohorts)
    total=len(values)+missed
    return (f"combined gate {'PASS' if passes_replay(*cohorts) else 'FAIL'} "
            f"hits {len(values)} / {total} missed {missed} "
            f"false positives {sum(len(s['false_hits']) for s in cohorts)} "
            f"duplicates {sum(s['duplicates'] for s in cohorts)} "
            f"premature {sum(len(s['premature']) for s in cohorts)} "
            f"first hits only: median ms {median(values) if values else None} "
            f"p95 ms {nearest_rank(values,95)}")

def nearest_rank(values, percentile):
    """Nearest-rank percentile over a sample, or None when the sample is empty."""
    ordered = sorted(values)
    if not ordered:
        return None
    rank = min(len(ordered), max(1, (percentile * len(ordered) + 99) // 100))
    return ordered[rank - 1]

def holdout_stats(actions, pairs, case_ms=3000, onset_ms=400):
    """First-event latency bookkeeping for the holdout replay, without audio or Node."""
    indices = [int(row[3]) // case_ms for row in actions]
    delays = {}
    first = {}
    for index, row in zip(indices, actions):
        first.setdefault(index, row)
        delays.setdefault(index, int(row[4]) - case_ms * index - onset_ms)
    premature = [i for i, row in zip(indices, actions)
                 if i < pairs and min(int(row[3]), int(row[4])) <= i * case_ms + onset_ms]
    matched = {k: v for k, v in delays.items() if 0 <= k < pairs and k not in premature}
    # The two timestamps are input sample positions. The difference includes
    # recognition and buffering, not just transport or speaker output.
    slow = {}
    for index, total in matched.items():
        if total <= 900:
            continue
        row = first[index]
        evidence = int(row[3]) - case_ms * index - onset_ms
        slow[index] = {'path': row[2], 'sample_ms': evidence,
                       'additional_stream_ms': total - evidence, 'total_ms': total}
    latencies = list(matched.values())
    return {'slow': slow, 'indices': indices, 'delays': delays, 'matched': matched,
            'latencies': latencies, 'hits': len(matched),
            'premature': premature,
            'missed': sorted(set(range(pairs)) - set(matched)),
            'false_hits': [i - pairs for i in indices if i >= pairs],
            'duplicates': len(indices) - len(delays),
            'p95': nearest_rank(latencies, 95),
            'max': max(latencies) if latencies else None}
