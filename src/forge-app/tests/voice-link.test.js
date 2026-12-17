import test from 'node:test';
import assert from 'node:assert/strict';
import {receive,voiceLink} from '../src/voiceLink.js';
import {makeRoom} from '../src/live/room.js';
import {liveLink} from '../src/live/link.js';
import {setImmediate as flush} from 'node:timers/promises';

const code='c'.repeat(32);
const issueKey='APP-1';
const result=id=>({ok:true,sourceId:id,evidence:{key:issueKey,pending:[],assignee:id}});
function setup(){
  const values=new Map();
  const db={get:async k=>values.get(k),set:async(k,v,options)=>{
    assert.ok(options.ttl.value<=12);
    if(values.has(k)&&options.keyPolicy==='FAIL_IF_EXISTS')throw Error('duplicate');
    values.set(k,v);
  }};
  const call=(op,n=1,user='host',key=issueKey,time=1000)=>voiceLink(db,{
    context:{accountId:user,extension:{issue:{key}}},payload:{op,code,n}
  },time);
  const send=(command,n=1,time=1000)=>receive(db,{method:'POST',body:JSON.stringify({code,n,command})},time);
  return {send,call,values};
}
test('one sender, one user and one Jira issue, with no arbitrary text or write command',async()=>{
  const {call,send,values}=setup();
  assert.equal((await send('owner')).outputKey,'ignored');
  assert.ok((await call('connect')).ok);
  assert.equal((await call('connect',1,'guest')).ok,false);
  for(const c of ['postRelay','acceptHandoff','my secret proposal','__proto__'])
    assert.equal((await send(c)).outputKey,'ignored');
  assert.deepEqual(await send('blockers'),{outputKey:'queued'});
  assert.equal((await send('stop')).outputKey,'ignored');
  assert.equal((await call('next',1,'guest')).ok,false);
  assert.equal((await call('next',1,'host','APP-2')).ok,false);
  assert.equal((await call('next')).command,'blockers');
  assert.equal((await call('next',1,'host',issueKey,18000)).command,'interrupt');
  assert.equal((await send('owner',2,601000)).outputKey,'ignored');
  assert.ok((await call('disconnect')).ok);
  assert.equal((await send('owner',2)).outputKey,'ignored');
  assert.doesNotMatch(JSON.stringify([...values]),/APP-1|host|secret proposal|cccccccc/);
});

test('follow-up takes its own reading and ignores the previous slow result',async()=>{
  let state;
  const pending=[];
  const room=makeRoom(()=>new Promise(resolve=>pending.push(resolve)),s=>state=s,()=>{});
  const old=room.accept('Hey Relay, what is blocking us?');
  const current=room.accept('Who owns it?');
  assert.equal(pending.length,2);
  pending[1](result('new'));
  await current;
  pending[0](result('old'));
  await old;
  assert.equal(state.evidence.assignee,'new');
  assert.equal(state.query.topic,'owner');
});

test('an interrupt during a live Jira read prevents the late voice reply',async()=>{
  let state,release,stops=0;
  const spoken=[];
  const room=makeRoom(()=>new Promise(resolve=>release=resolve),s=>state=s,()=>{});
  const link=liveLink({room,view:()=>state,voice:{stopAudio(){stops++;}},show(){},
    speak:e=>spoken.push(e),invoke:async(name,{op,n})=>{
      assert.equal(name,'voiceLink');
      return {ok:true,command:op==='next'?['owner','interrupt'][n-1]:undefined};
    }});
  try{
    await link.connect(issueKey,code);
    await new Promise(resolve=>setTimeout(resolve,180));
    assert.equal(stops,2);
    release(result('late'));
    await flush();
    assert.deepEqual(spoken,[]);
  }finally{link.disconnect();}
});

test('a detached microphone loses its lease unless the signed-in Jira window is polling',async()=>{
  const {call,send}=setup();
  assert.equal((await send('ping',0)).outputKey,'ignored');
  assert.ok((await call('connect')).ok);
  assert.equal((await send('ping',0)).outputKey,'queued');
  assert.equal((await send('ping',0,20000)).outputKey,'ignored');
  assert.equal((await call('next')).command,undefined);
  await call('disconnect');
  assert.equal((await send('ping',0)).outputKey,'ignored');
});

test('desk audio accepts only a bound, fresh category and never issue text',async()=>{
  const {call,send,values}=setup();
  const db={get:async k=>values.get(k),set:async(k,v)=>values.set(k,v)};
  const cue=(clip,user='host',now=1200)=>voiceLink(db,{context:{accountId:user,extension:{issue:{key:issueKey}}},
    payload:{code,n:1,op:'cue',clip}},now);
  await call('connect');
  assert.equal((await cue('app')).ok,false);
  await send('owner');
  assert.equal((await send('cue')).outputKey,'queued');
  for(const bad of ['blocked','APP-1','__proto__'])assert.equal((await cue(bad)).ok,false);
  assert.equal((await cue('app','guest')).ok,false);
  assert.ok((await cue('app')).ok);
  assert.equal((await send('cue',1,1500)).outputKey,'cueapp');
  assert.equal((await send('cue',1,9300)).outputKey,'queued');
  await call('disconnect');
  assert.equal((await send('cue')).outputKey,'ignored');
});
