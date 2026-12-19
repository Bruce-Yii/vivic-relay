"""Score anonymized, paired handoff observations. Never connects to Jira."""
import argparse
import csv
import hashlib
import json
import re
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


def load_cases(path):
    if path is None:
        return None, None
    cases = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    if not isinstance(cases, dict) or set(cases) != {'A','B'}:
        raise ValueError('Supply cases A and B')
    keys = set()
    for case in cases.values():
        if (not isinstance(case, dict) or set(case) != FLOWS.union(DIMENSIONS)
                or any(not isinstance(v,str) or not v.strip() or not v.isprintable()
                       for v in case.values())):
            raise ValueError('Each case needs jira, relay and four single-line answers')
        for flow in FLOWS:
            key = case[flow]
            if not re.fullmatch('[A-Z][A-Z0-9_]*-[1-9][0-9]*',key) or key in keys:
                raise ValueError('Supply four distinct issue keys')
            keys.add(key)
    canonical = json.dumps(cases,sort_keys=True).encode()
    return cases, hashlib.sha256(canonical).hexdigest()


def read_plan(plan, digest):
    parts = plan.read_text(encoding='utf8').split()
    if len(parts) not in (3,4) or parts[3:] != ([digest] if digest else []):
        raise ValueError('Missing or changed case sheet or plan. Use the original --cases file.')
    return tuple(map(int,parts[:3]))


def validate_values(row):
    for k in (*DIMENSIONS, 'stale', 'harmful'):
        if row[k] not in ('0','1'):
            raise ValueError('Use 0 or 1 for '+k)
    if not row['ms'].isdecimal() or not row['questions'].isdecimal() or int(row['ms']) <= 0:
        raise ValueError('Invalid time or question count')


def validate_task(row, task, timeout):
    if (set(row) not in (set(FIELDS),set(LEGACY_FIELDS)) or not all(row.values()) or
            any(row[k]!=v for k,v in task.items())):
        raise ValueError('Incomplete observation or plan mismatch')
    validate_values(row)
    attempt_history(row)
    if int(row['ms'])>timeout and all(row[k]=='1' for k in ('scope','owner','stop','evidence')):
        raise ValueError('Late completion marked correct at the deadline')


def score_file(path, *, cases=None, manual=False):
    path=Path(path)
    if path.with_suffix(path.suffix+'.active').exists():
        raise ValueError('Unfinished timed task. Do not score an interrupted session.')
    with path.open(encoding='utf-8-sig', newline='') as f:
        reader=csv.DictReader(f)
        if reader.fieldnames not in (FIELDS,LEGACY_FIELDS):
            raise ValueError(','.join(FIELDS))
        rows=list(reader)
    plan=path.with_suffix(path.suffix+'.plan')
    if manual:
        if plan.exists() or cases is not None:
            raise ValueError('Manual mode cannot override a plan or case sheet')
    else:
        if not plan.exists():
            raise ValueError('Missing trial plan. Use --manual for descriptive statistics only.')
        _, digest = load_cases(cases)
        groups,timeout,seed=read_plan(plan,digest)
        if groups<1 or timeout<=0 or len(rows)!=groups*6:
            raise ValueError('Incomplete or invalid trial plan. Resume the original observation session.')
        for row,task in zip(rows,schedule(groups,random.Random(seed)),strict=True):
            validate_task(row,task,timeout)
    report = score(rows)
    report.update(plan_verified=not manual, cases_verified=cases is not None,
                  numeric_target_met=report['meets_target'])
    if cases is None:
        report['meets_target'] = None
    return report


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
        validate_values(r)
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
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv',type=Path)
    parser.add_argument('--cases',type=Path)
    parser.add_argument('--manual',action='store_true',help='Descriptive statistics only')
    args=parser.parse_args()
    try:
        result=score_file(args.csv,cases=args.cases,manual=args.manual)
    except (ValueError,OSError) as exc:
        raise SystemExit(str(exc))
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result['meets_target'] else 1)
