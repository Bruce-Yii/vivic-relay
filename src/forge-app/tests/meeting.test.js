import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTurn, meetingStream, readMeeting } from '../src/core/meeting.js';
import { reviewGate } from '../src/core/relay.js';

const event = (n,text) => ({action:'input.transcript.done',data:{turn:'u'+n,text}});

test('extended acknowledgment does not take the floor but a concrete question can',()=>{
  const audio='杭州气温也比较适合户外活动';
  for(const text of ['嗯，那还挺好的','okay','嗯','Sam: Sounds good!','可以。']) {
    assert.deepEqual(classifyTurn(text,audio),{kind:'ack', interrupt:false});
  }
  assert.deepEqual(classifyTurn('那上海是不是更合适？',audio),{kind:'question',interrupt:true});
  assert.deepEqual(classifyTurn('等等，改成安卓 5%。',audio),{kind:'correction',interrupt:true});
  assert.notEqual(classifyTurn('Okay, but do not launch.').kind,'ack');
});

test('notes preserve the source, including names and constraints, for manual selection',()=>{
  const turns=readMeeting('Maya: Launch both.\nLeo: Wait, only Android at 5%.\nOkay.\nWhich build?');
  assert.deepEqual(turns.map(t=>t.kind),['question','ack','correction','statement']);
  assert.equal(turns[2].text,'Leo: Wait, only Android at 5%.');
  assert.equal(readMeeting('Do not publish: legal review pending')[0].text,'Do not publish: legal review pending');
});

test('wire replay ignores assistant speech, partials, tools and duplicate finals',()=>{
  const lines = [{action:'input.transcript.partial'}, event(1,'A'),{action:'output.transcript.done',data:{text:'B'}},
    {action:'response.function_call_arguments.done'},event(1,'A'),event(2,'Wait, C')];
  assert.deepEqual(readMeeting(lines.map(x=>JSON.stringify(x)).join('\n')).map(t=>t.text),['Wait, C','A']);
});

test('VIVIC logs stay in one session and conflicting duplicates fail closed',()=>{
  const line={s:'first',a:'input.transcript.done',turn:'u1',text:'Release 20%'};
  const stream=meetingStream();
  assert.equal(stream.ingest(line).index,1);
  assert.throws(()=>stream.ingest({...line,s:'second'}),/one meeting/);
  assert.throws(()=>stream.ingest({...line,text:'Release 80%'}),/Conflicting/);
  assert.throws(()=>readMeeting('{"action":"input.transcript.done"}'),/turn ID/);
  assert.throws(()=>readMeeting('{"action":"response.ended"}\nnot json'),/line 2/);
  assert.throws(()=>readMeeting('x'.repeat(12001)),/shorter/);
});

test('a late final cannot undo a newer correction while a Jira request is pending',async()=>{
  const stream=meetingStream(), gate=reviewGate(), seen=[];
  const receive=e=>{
    const t=stream.ingest(e);
    if(t?.invalidates)gate.invalidate();
    return t;
  };
  receive(event(1,'All users'));
  const stale=gate.run(async()=>'old',r=>seen.push(r));
  receive(event(3,'Wait, Android only.'));
  const fresh=gate.run(async()=>'new',r=>seen.push(r));
  assert.equal(receive(event(2,'Include iOS')).late,true);
  receive(event(4,'嗯，那还挺好的'));
  await Promise.all([stale,fresh]);
  assert.deepEqual(seen,['new']);
});

test('playback metadata cannot silence release changes or override duplicate finals',()=>{
  const log={s:'one',a:'input.transcript.done',turn:'u1',text:'Tom, yes.',playback:'stop'};
  const parse=o=>readMeeting(JSON.stringify(o))[0];
  assert.equal(parse(log).kind,'control');
  assert.equal(parse({...log,playback:undefined}).kind,'statement');
  for(const text of ['Release, yes.','Wait, Android only at 5%.','Stop the rollout.','Ship, yes.'])
    assert.ok(parse({...log,text}).invalidates);
  assert.throws(()=>readMeeting([log,{...log,playback:undefined}].map(o=>JSON.stringify(o)).join('\n')),/Conflicting/);
});
