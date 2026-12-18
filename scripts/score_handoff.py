"""Score anonymized, paired handoff observations. Never connects to Jira."""
import csv
from collections import Counter, defaultdict
from statistics import median

FIELDS = 'participant role order case flow ms scope owner stop evidence questions stale harmful'.split()
ROLES = {'host', 'qa', 'oncall'}
FLOWS = {'jira', 'relay'}


def score(rows):
    people = defaultdict(list)
    times = {k: [] for k in FLOWS}
    questions, mistakes, stale = Counter(), Counter(), Counter()
    errors = Counter()
    harmful = False
    for r in rows:
        if set(r) != set(FIELDS) or not all(r.values()):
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
                field_errors=dict(errors), stale=dict(stale), harmful=harmful,
                relay_over_60s=sum(t>60000 for t in times['relay']),
                median_ms=None if gain is None else dict(jira=baseline, relay=current),
                improvement_percent=gain,
                meets_target=gain is not None and not harmful and not stale['relay']
                and max(times['relay'])<=60000 and 10*current<=7*baseline)


if __name__ == '__main__':
    import json, sys
    with open(sys.argv[1], encoding='utf-8-sig', newline='') as f:
        reader=csv.DictReader(f)
        if reader.fieldnames!=FIELDS:
            raise ValueError(','.join(FIELDS))
        result=score(reader)
    print(json.dumps(result, indent=2))
    raise SystemExit(0 if result['meets_target'] else 1)
