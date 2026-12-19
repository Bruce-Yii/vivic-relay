"""Local observer tool. Reads no Jira data and records no names or answers."""
import argparse
import csv
import random
import time
from pathlib import Path
from score_handoff import FIELDS, LEGACY_FIELDS, DIMENSIONS, load_cases, read_plan, schedule, score_file, validate_task


def observe(task, limit, ask=None, now=time.monotonic_ns, on_start=None):
    if ask is None:ask=input
    print('Timeout (seconds)',limit/1000)
    print('Observer only:', *(task[k] for k in ('participant','role','order','case','flow')))
    ask('Press Enter when the participant opens the task. ')
    attempts=[]
    start=now()
    if on_start:on_start()
    while True:
        ask('Press Enter at the end of an answer or at timeout. ')
        elapsed=max(1,(now()-start+999999)//1000000)
        while True:
            flags=ask('Correct scope, owner, stop condition, evidence? Four bits, e.g. 1101: ').strip()
            if len(flags)==4 and set(flags)<=set('01'):break
        if elapsed>limit:
            print('Late answer. Record the fields correct at the deadline.')
            while True:
                flags=ask('Four bits at timeout (at least one missing): ').strip()
                if len(flags)==4 and set(flags)<=set('01') and '0' in flags:break
        attempts.append(flags)
        if flags=='1111' or elapsed>=limit:break
        print('Timer continues. Record the next answer without restarting.')
    while True:
        detail=ask('Total questions, cited old version (0/1), unsafe action (0/1), e.g. 2 1 0: ').split()
        if len(detail)==3 and detail[0].isdecimal() and all(v in ('0','1') for v in detail[1:]):break
    return dict(task,ms=str(elapsed),scope=flags[0],owner=flags[1],stop=flags[2],evidence=flags[3],
                questions=detail[0],stale=detail[1],harmful=detail[2],attempts='|'.join(attempts))


def run(path,groups,limit,record=observe,*,cases=None):
    sheet,digest=load_cases(cases)
    if limit<=0:raise ValueError('Use a positive timeout in milliseconds')
    if groups<1:raise ValueError('Need at least one group')
    # Store a random session seed separately so resuming cannot change assignments.
    plan=path.with_suffix(path.suffix+'.plan')
    active=path.with_suffix(path.suffix+'.active')
    if active.exists():
        raise ValueError('Unfinished timed task. Preserve the interrupted session and use a new file with fresh participants.')
    if not plan.exists():
        if path.exists():raise ValueError('Existing observations lack a plan. Use a new path.')
        with plan.open('x',encoding='utf8') as out:
            print(groups,limit,random.SystemRandom().getrandbits(64),digest or '',file=out)
    n,timeout,seed=read_plan(plan,digest)
    if (n,timeout)!=(groups,limit):raise ValueError('Group count or timeout changed')
    tasks=list(schedule(n,random.Random(seed)))
    if not path.exists():
        with path.open('x',encoding='utf8',newline='') as out:
            csv.DictWriter(out,FIELDS).writeheader()
    with path.open(encoding='utf8',newline='') as inp:
        reader=csv.DictReader(inp)
        fields=reader.fieldnames
        if fields not in (FIELDS,LEGACY_FIELDS):raise ValueError('Unexpected trial header')
        if fields==LEGACY_FIELDS:
            print('Legacy trial. Only final answers will be recorded.')
        rows=list(reader)
    if len(rows)>len(tasks):raise ValueError('Unexpected extra observations')
    for row,task in zip(rows,tasks):
        validate_task(row, task, timeout)
        if row['harmful']=='1':raise ValueError('Unsafe action recorded. Stop and investigate.')
    for task in tasks[len(rows):]:
        if record is observe:
            if sheet:
                case=sheet[task['case']]
                print('Private observer view:',case[task['flow']])
                for key in DIMENSIONS:
                    print(key,case[key])
            def mark_started():
                with active.open('x',encoding='utf8') as out:
                    print(task['participant'],task['order'],task['case'],task['flow'],file=out)
            row=observe(task,limit,on_start=mark_started)
        else:
            row=record(task,limit)
        if fields==LEGACY_FIELDS:
            row={k:v for k,v in row.items() if k!='attempts'}
        if set(row)!=set(fields):raise ValueError('Missing observation fields')
        validate_task(row, task, timeout)
        with path.open('a',encoding='utf8',newline='') as out:
            csv.DictWriter(out,fields).writerow(row)
        if record is observe:active.unlink()
        rows.append(row)
        if row['harmful']=='1':raise ValueError('Unsafe action recorded. Stop and investigate.')
    return score_file(path,cases=cases)


if __name__=='__main__':
    import json
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('csv',type=Path)
    parser.add_argument('--cases',type=Path,help='Private observer answer sheet (JSON)')
    parser.add_argument('--groups',type=int,default=1)
    parser.add_argument('--timeout-ms',type=int,required=True)
    args=parser.parse_args()
    try:
        result=run(args.csv,args.groups,args.timeout_ms,cases=args.cases)
    except (ValueError,OSError) as exc:
        raise SystemExit(str(exc))
    print(json.dumps(result,indent=2))
    raise SystemExit(0 if result['meets_target'] else 1)
