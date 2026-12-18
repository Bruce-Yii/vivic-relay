"""Latency and accuracy metrics for paired speech replays."""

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
    for index, row in zip(indices, actions):
        delays.setdefault(index, int(row[4]) - case_ms * index - onset_ms)
    matched = {k: v for k, v in delays.items() if k < pairs}
    latencies = list(matched.values())
    return {'indices': indices, 'delays': delays, 'matched': matched,
            'latencies': latencies, 'hits': len(matched),
            'missed': sorted(set(range(pairs)) - set(indices)),
            'false_hits': [i - pairs for i in indices if i >= pairs],
            'duplicates': len(indices) - len(delays),
            'p95': nearest_rank(latencies, 95),
            'max': max(latencies) if latencies else None}
