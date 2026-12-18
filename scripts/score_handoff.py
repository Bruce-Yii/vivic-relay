"""Score anonymized, paired handoff observations. Never connects to Jira."""
import csv
import itertools
import random
from pathlib import Path
from collections import Counter, defaultdict
from statistics import median

LEGACY_FIELDS = 'participant role order case flow ms scope owner stop evidence questions stale harmful'.split()
FIELDS = LEGACY_FIELDS + ['attempts']
DIMENSIONS = ('scope','owner','stop','evidence')
ROLES = {'host', 'qa', 'oncall'}
FLOWS = {'jira', 'relay'}


def schedule(groups, rng):
    if groups < 1:
        raise ValueError('Supply at least one group of three participants')
    combos=list(itertools.product(('jira','relay'),('A','B')))
    rng.shuffle(combos)
    for i,role in enumerate(('host','qa','oncall')*groups):
        first,case=combos[i%4]
        for order in ('1','2'):
            yield dict(participant=f'P{i+1:03d}',role=role,order=order,case=case,flow=first)
            first='relay' if first=='jira' else 'jira'
            case='B' if case=='A' else 'A'


def attempt_history(row):
    """Four bits per observation, including the final state at timeout."""
    if 'attempts' not in row:
        return None
    history = row['attempts'].split('|')
    if (any(len(bits)!=4 or not set(bits)<=set('01') for bits in history)
            or '1111' in history[:-1]
            or history[-1]!=''.join(row[k] for k in DIMENSIONS)):
        raise ValueError('Invalid attempts or final state mismatch')
    return history


def validate_task(row, task, timeout):
    if (set(row) not in (set(FIELDS),set(LEGACY_FIELDS)) or not all(row.values()) or
            any(row[k]!=v for k,v in task.items())):
        raise ValueError('Incomplete observation or plan mismatch')
    attempt_history(row)
    if int(row['ms'])>timeout and all(row[k]=='1' for k in ('scope','owner','stop','evidence')):
        raise ValueError('Late completion marked correct at the deadline')


def score_file(path):
    path=Path(path)
    if path.with_suffix(path.suffix+'.active').exists():
        raise ValueError('Unfinished timed task. Do not score an interrupted session.')
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader=csv.DictReader(f)
        if reader.fieldnames not in (FIELDS,LEGACY_FIELDS):
            raise ValueError(','.join(FIELDS))
        rows=list(reader)
    plan=path.with_suffix(path.suffix+'.plan')
    if plan.exists():
        groups,timeout,seed=map(int,plan.read_text(encoding='utf8').split())
        if groups<1 or timeout<=0 or len(rows)!=groups*6:
            raise ValueError('Incomplete or invalid trial plan. Resume the original observation session.')
        for row,task in zip(rows,schedule(groups,random.Random(seed)),strict=True):
            validate_task(row,task,timeout)
    return score(rows)


def score(rows):
    people = defaultdict(list)
    times = {k: [] for k in FLOWS}
    questions, mistakes, stale = Counter(), Counter(), Counter()
    errors = Counter()
    complete_history = True
    retries = Counter()
    first_correct = Counter()
    prior_errors = Counter()
    harmful = False
    for r in rows:
        if set(r) not in (set(FIELDS),set(LEGACY_FIELDS)) or not all(r.values()):
            raise ValueError('Missing or unexpected fields')
        flow = r['flow']
        if (flow not in FLOWS or r['role'] not in ROLES or
                r['case'] not in ('A', 'B') or r['order'] not in ('1', '2')):
            raise ValueError('Invalid flow, role, case or order')
        for k in ('scope', 'owner', 'stop', 'evidence', 'stale', 'harmful'):
            if r[k] not in ('0', '1'):
                raise ValueError('Use 0 or 1 for '+k)
        if int(r['ms']) <= 0 or int(r['questions']) < 0:
            raise ValueError('Invalid time or question count')
        history = attempt_history(r)
        if history is None:
            complete_history = False
        else:
            retries[flow] += len(history)-1
            first_correct[flow] += history[0]=='1111'
            for bits in history[:-1]:
                prior_errors.update(flow+'_'+k for k,v in zip(DIMENSIONS,bits) if v=='0')
        people[r['participant']].append(r)
        times[flow].append(int(r['ms']))
        questions[flow] += int(r['questions'])
        stale[flow] += int(r['stale'])
        harmful |= r['harmful'] == '1'
        wrong = [k for k in ('scope', 'owner', 'stop', 'evidence') if r[k]=='0']
        errors.update(flow+'_'+k for k in wrong)
        mistakes[flow] += bool(wrong)
    if {pair[0]['role'] for pair in people.values()} != ROLES:
        raise ValueError('Include host, QA and on-call participants')
    for pair in people.values():
        if (len(pair)!=2 or pair[0]['role']!=pair[1]['role'] or
                {r['flow'] for r in pair}!=FLOWS or
                len({r['case'] for r in pair})!=2 or len({r['order'] for r in pair})!=2):
            raise ValueError('Each person needs both flows on different cases and turns')
    relay = [r for pair in people.values() for r in pair if r['flow']=='relay']
    if any(len({r[k] for r in relay})!=2 for k in ('case', 'order')):
        raise ValueError('Vary both Relay order and case across participants')
    baseline, current = median(times['jira']), median(times['relay'])
    # A wrong answer is never a fast completion. Retain the entire cohort.
    gain = None if sum(mistakes.values()) else round(100*(1-current/baseline), 2)
    return dict(participants=len(people), questions=dict(questions), incorrect=dict(mistakes),
                first_correct=dict(first_correct) if complete_history else None,
                retries=dict(retries) if complete_history else None,
                prior_field_errors=dict(prior_errors) if complete_history else None,
                field_errors=dict(errors), stale=dict(stale), harmful=harmful,
                relay_over_60s=sum(t>60000 for t in times['relay']),
                median_ms=None if gain is None else dict(jira=baseline, relay=current),
                improvement_percent=gain,
                meets_target=gain is not None and not harmful and not stale['relay']
                and max(times['relay'])<=60000 and 10*current<=7*baseline)


if __name__ == '__main__':
    import json, sys
    try:
        result=score_file(sys.argv[1])
    except ValueError as exc:
        raise SystemExit(str(exc))
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result['meets_target'] else 1)
