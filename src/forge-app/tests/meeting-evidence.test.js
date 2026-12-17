import test from 'node:test';
import assert from 'node:assert/strict';
import { meetingEvidence,relayReview } from '../src/relayService.js';
import { makeRoom } from '../src/live/room.js';
import { badIssue } from './fixtures.js';

function setup(){
  const raw=badIssue(),calls=[];
  let state,reads=0,stops=0;
  const client={getIssueRaw:async()=>{reads++;return raw;}};
  const room=makeRoom((name,args)=>{
    calls.push([name,args]);
    if(name==='meetingEvidence')return meetingEvidence(client,raw.key);
    if(name==='reviewRelay')return relayReview(client,raw.key,args);
    throw Error('Unexpected write');
  },s=>state=s,()=>stops++);
  return {room,client,calls,raw,get state(){return state;},get stops(){return stops;},get reads(){return reads;}};
}

test('passive evidence contains no plan, description or comment and cannot authorize a write',async()=>{
  const f=setup();
  f.room.accept('Private discussion');
  await f.room.refresh();
  assert.deepEqual(f.calls,[['meetingEvidence',{}]]);
  assert.deepEqual(Object.keys(f.state.evidence).sort(),['assignee','dependencies','key','pending','question','status','updated']);
  assert.equal(f.state.checked,null);
  assert.equal(f.state.selected,null);
  assert.equal(f.reads,1);
  assert.equal((await meetingEvidence(f.client,null)).ok,false);
  assert.equal(f.reads,1);
});

test('an unchanged source preserves a preview, a changed blocker withdraws it even without a parent edit',async()=>{
  const f=setup();
  f.raw.fields.issuelinks=[{type:{name:'Blocks'},inwardIssue:{key:'APP-22',fields:{status:{name:'Open',statusCategory:{key:'new'}}}}}];
  f.room.accept('Android 5%');
  await f.room.select(1);
  const preview=f.state.checked;
  assert.equal(f.state.evidence.pending.length,1);
  await f.room.refresh();
  assert.equal(f.state.checked,preview);
  const before=f.stops;
  f.raw.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='done';
  await f.room.refresh();
  assert.equal(f.stops,before+1);
  assert.equal(f.state.evidence.pending.length,0);
  assert.equal(f.state.checked,null);
  await f.room.post(preview);
  assert.equal(f.calls.length,3);
});

test('a delayed background read cannot overwrite a newer review or a different session',async()=>{
  let state;
  const a=Promise.withResolvers(),b=Promise.withResolvers(),queue=[a,b];
  const room=makeRoom(name=>name==='meetingEvidence'?queue.shift().promise:
    {ok:true,sourceId:'current',revision:'p',review:{key:'APP-1'}},s=>state=s,()=>{});
  const first=room.refresh();
  room.accept('Current plan');
  await room.select(1);
  a.resolve({ok:true,sourceId:'stale',evidence:{key:'APP-2'}});
  await first;
  assert.equal(state.evidence.key,'APP-1');
  assert.equal(state.checked.revision,'p');
  const second=room.refresh();
  room.reset();
  b.resolve({ok:true,sourceId:'older',evidence:{key:'APP-3'}});
  await second;
  assert.equal(state.evidence,null);
  assert.equal(state.refreshing,false);
});

test('a failed refresh hides evidence and prevents posting during and after the read',async()=>{
  const f=setup();
  f.room.accept('Launch');
  await f.room.select(1);
  const preview=f.state.checked;
  const pending=Promise.withResolvers();
  f.client.getIssueRaw=()=>pending.promise;
  const read=f.room.refresh();
  await f.room.refresh();
  await f.room.post(preview);
  pending.reject(Error('No access'));
  await read;
  assert.equal(f.state.checked,null);
  assert.equal(f.state.evidence,null);
  assert.match(f.state.sourceError,/unavailable/);
  assert.equal(f.calls.length,2);
});

test('two corrections during a refresh retire both earlier plans without leaking their wording',async()=>{
  const f=setup();
  f.room.accept('Both at 25%');
  await f.room.select(1);
  const read=f.room.refresh();
  f.room.accept('Wait, Android at 5%');
  f.room.accept('嗯，那还挺好的');
  f.room.accept('更正，今天不发布');
  await read;
  assert.equal(f.state.checked,null);
  assert.equal(f.state.evidence.key,f.raw.key);
  assert.deepEqual(f.state.turns.map(t=>t.replacedBy),[undefined,undefined,4,2]);
  await f.room.select(1);
  await f.room.select(2);
  assert.deepEqual(f.calls,[['reviewRelay',{plan:'Both at 25%'}],['meetingEvidence',{}]]);
  await f.room.select(4);
  assert.equal(f.state.checked.review.plan,'更正，今天不发布');
});
