import test from 'node:test';
import assert from 'node:assert/strict';
import {relayReview,handoff} from '../src/relayService.js';
import {makeRoom} from '../src/live/room.js';
import {badIssue} from './fixtures.js';

async function setup({seed=true,fail=false,author='host',accountType='atlassian',id='102'}={}){
  const issue=badIssue(),db=new Map();
  issue.fields.assignee=accountType===null?null:{accountId:'qa',displayName:'Sam',accountType};
  let comment,writes=0;
  const store={
    get:async key=>db.get(key),
    set:async(key,value,options)=>{
      assert.equal(options.keyPolicy,'FAIL_IF_EXISTS');
      if((fail&&key.startsWith('relay-proposal-'))||db.has(key))throw Error('not stored');
      db.set(key,value);
    }
  };
  const client={getIssueRaw:async()=>structuredClone(issue),
    latestComment:async()=>structuredClone(comment),
    addComment:async(key,body)=>{
      writes++;
      issue.fields.updated='2026-12-18T00:00:00Z';
      comment={body,id,author:{accountId:author},created:issue.fields.updated,updated:issue.fields.updated};
      return comment.id;
    }};
  const plan='Android 5%, pause at 1% errors';
  const {revision}=await relayReview(client,issue.key,{plan});
  const posted=seed && await relayReview(client,issue.key,{plan,revision},true,store);
  const invoke=(actor='qa',expected=null)=>handoff(client,store,issue.key,actor,expected);
  return {issue,db,store,client,comment,posted,invoke,get writes(){return writes;}};
}

test('a different view of linked issues cannot attest to the same evidence or reveal a hidden dependency',async()=>{
  const f=await setup();
  const proposal=await f.invoke();
  assert.ok(proposal.evidence.pending.length);
  const received=await f.invoke('qa',proposal.version);
  assert.ok(received.acceptedAt);
  const restricted={...f.client,getIssueRaw:async()=>{
    const issue=structuredClone(f.issue);
    issue.fields.issuelinks=[];
    return issue;
  }};
  const read=await handoff(restricted,f.store,f.issue.key,'observer');
  assert.equal(read.kind,'recheck');
  assert.deepEqual(read.evidence.pending,[]);
  assert.equal(read.acceptedAt,undefined);
  assert.equal(JSON.stringify(read).includes(proposal.evidence.pending[0].key),false);
  assert.equal((await handoff(restricted,f.store,f.issue.key,'qa',proposal.version)).ok,false);
  assert.equal((await f.invoke('host')).acceptedAt,received.acceptedAt);
});

test('only the actual Jira assignee can accept, two submissions have one durable receipt',async()=>{
  const f=await setup();
  assert.equal(f.posted.indexed,true);
  const current=await f.invoke();
  assert.equal(current.canAccept,true);
  assert.equal((await f.invoke('host',current.version)).ok,false);
  assert.equal((await f.invoke('observer',current.version)).ok,false);
  assert.equal((await f.invoke('qa','unrelated')).ok,false);
  const [a,b]=await Promise.all([f.invoke('qa',current.version),f.invoke('qa',current.version)]);
  assert.ok(a.acceptedAt);
  assert.equal(a.acceptedAt,b.acceptedAt);
  assert.equal((await f.invoke('host')).acceptedAt,a.acceptedAt);
  assert.equal(f.db.size,3);
  assert.equal([...f.db.keys()].filter(k=>k.startsWith('relay-post-')).length,1);
  assert.equal(f.writes,1);
  assert.doesNotMatch(JSON.stringify([...f.db]),/Android|Sam|PROJ-88/);
});

test('the author cannot attest for a second person, even if self-assigned',async()=>{
  const f=await setup({author:'qa'});
  const h=await f.invoke();
  assert.equal(h.canAccept,false);
  assert.match(h.reason,/different teammate/);
  assert.equal((await f.invoke('qa',h.version)).ok,false);
});

test('a solo proposer can read an unassigned receipt without implying that anyone accepted',async()=>{
  const f=await setup({accountType:null});
  const receipt=await f.invoke('host');
  assert.equal(receipt.commentId,'102');
  assert.equal(receipt.canAccept,false);
  assert.equal(receipt.acceptedAt,null);
  assert.match(receipt.reason,/No assignee.*review a new proposal/);
  assert.equal((await f.invoke('host',receipt.version)).ok,false);
  assert.equal(f.writes,1);
});

test('reassignment, blocker changes, deletion, edited or copied comments withdraw the receipt',async()=>{
  for(const change of [
    f=>f.issue.fields.assignee.accountId='another',
    f=>f.issue.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='done',
    f=>f.client.latestComment=async()=>null,
    f=>f.comment.body.content[1].content[0].text='Both 25%',
    f=>f.comment.id='103',
    f=>f.issue.fields.updated='2026-12-18T01:00:00Z'
  ]){
    const f=await setup();
    const h=await f.invoke();
    assert.ok((await f.invoke('qa',h.version)).acceptedAt);
    change(f);
    assert.equal((await f.invoke()).ok,false);
    assert.equal((await f.invoke('qa',h.version)).ok,false);
  }
});

test('correction during storage write is detected on readback',async()=>{
  const f=await setup();
  const h=await f.invoke();
  const save=f.store.set;
  f.store.set=async(...args)=>{await save(...args);f.comment.id='changed';};
  assert.equal((await f.invoke('qa',h.version)).ok,false);
});

test('indexing failure does not invite a duplicate comment or permit a claim',async()=>{
  const f=await setup({fail:true});
  assert.deepEqual(f.posted,{ok:true,commentId:'102',indexed:false});
  assert.equal((await f.invoke()).ok,false);
  assert.equal(f.writes,1);
});

test('a comment replaced during the initial lookup never reaches the recipient as actionable',async()=>{
  for(const change of ['replace','edit','hidden']){
    const f=await setup(),reading=Promise.withResolvers(),resume=Promise.withResolvers();
    const get=f.store.get;
    f.store.get=async key=>{
      if(key.startsWith('relay-accepted-')){
        reading.resolve();
        await resume.promise;
      }
      return get(key);
    };
    let state;
    const room=makeRoom(()=>f.invoke('qa'),s=>state=s,()=>{});
    const pending=room.checkHandoff();
    await reading.promise;
    const newer=structuredClone(f.comment);
    if(change==='replace')newer.id='103';
    if(change==='edit')newer.body.content[1].content[0].text='New plan';
    f.client.latestComment=async()=>change==='hidden'?null:newer;
    resume.resolve();
    await pending;
    assert.equal(state.handoff,null,change);
    assert.equal(state.reading,false);
    assert.equal([...f.db.keys()].some(key=>key.startsWith('relay-accepted-')),false);
  }
});

test('late reads cannot cross sessions and old buttons cannot accept a different version',async()=>{
  const f=await setup(),pending=Promise.withResolvers();
  let state;
  const room=makeRoom(()=>pending.promise,s=>state=s,()=>{});
  const task=room.checkHandoff();
  room.reset();
  pending.resolve(await f.invoke());
  await task;
  assert.equal(state.handoff,null);
  await room.checkHandoff();
  const snapshot=state.handoff;
  room.accept('Wait, stop the release.');
  await room.checkHandoff(snapshot);
  assert.equal(state.handoff,null);
});

test('the assignee can ask about blockers before review and ownership before acceptance',async()=>{
  const f=await setup();
  let state;
  const calls=[];
  const room=makeRoom((action,args)=>{
    calls.push(action);
    return f.invoke('qa',args.version);
  },s=>state=s,()=>{});
  await room.accept('Relay, what is blocking us?');
  await room.checkHandoff();
  const first=state.handoff;
  assert.equal(first?.canAccept,true);
  await room.accept('Relay, who owns it?');
  const current=state.handoff;
  assert.equal(current?.version,first.version);
  await room.checkHandoff(first);
  assert.equal(calls.includes('acceptHandoff'),false);
  await room.checkHandoff(current);
  assert.ok(state.handoff?.acceptedAt);
  const host=await f.invoke('host');
  assert.equal(host.acceptedAt,state.handoff.acceptedAt);
  assert.equal(host.commentId,first.commentId);
  assert.equal(state.turns.length,2);
  assert.deepEqual(calls,['meetingEvidence','readHandoff','readHandoff','acceptHandoff']);
  assert.equal(f.writes,1);
});

test('a question after a local correction never reopens the old Jira proposal',async()=>{
  const f=await setup();
  let state;
  const calls=[];
  const room=makeRoom((action,args)=>{
    calls.push(action);
    return f.invoke('qa',args.version);
  },s=>state=s,()=>{});
  await room.checkHandoff();
  const first=state.handoff;
  room.accept('Wait, hold iOS.');
  await room.accept('Relay, who owns it?');
  await room.checkHandoff();
  await room.checkHandoff(first);
  assert.equal(state.handoff,null);
  assert.deepEqual(calls,['readHandoff','meetingEvidence']);
  assert.equal((await f.invoke()).acceptedAt,null);
});

test('acceptance disables a second click and pins the issue while the result is pending',async()=>{
  const f=await setup();
  let state,count=0;
  const room=makeRoom((action,args)=>{
    if(action==='acceptHandoff')count++;
    return f.invoke('qa',args.version);
  },s=>state=s,()=>{});
  await room.checkHandoff();
  const h=state.handoff;
  const first=room.checkHandoff(h);
  assert.equal(state.accepting,true);
  room.reset();
  await room.checkHandoff(h);
  await first;
  assert.equal(count,1);
  assert.ok(state.handoff.acceptedAt);
  assert.equal(state.posting,false);
});

test('a missing handoff preserves fresh issue facts but access failure clears them',async()=>{
  const f=await setup({fail:true});
  let state;
  const room=makeRoom(()=>f.invoke(),s=>state=s,()=>{});
  await room.checkHandoff();
  assert.equal(state.handoff,null);
  assert.equal(state.evidence.pending[0].key,'PROJ-88');
  f.client.getIssueRaw=async()=>{throw Error('No access');};
  await room.checkHandoff();
  assert.equal(state.evidence,null);
});

import {relayBrief} from '../src/relayBrief.js';

test('application assignees cannot take a personal handoff even with a human-looking name',async()=>{
  const f=await setup({accountType:'app'});
  const h=await f.invoke();
  assert.equal(h.canAccept,false);
  assert.equal((await f.invoke('qa',h.version)).ok,false);
  const brief=await relayBrief(f.client,f.store,f.issue.key);
  assert.equal(brief.appAssignee,true);
  assert.match(brief.text,/application account/);
  assert.equal(brief.acceptedAt,undefined);
});

test('Relay brief and panel agree on proposal, author-independent acceptance and visible blockers',async()=>{
  const f=await setup();
  const reader={get:f.store.get,set:()=>assert.fail('A brief must be read only')};
  const proposed=await relayBrief(f.client,reader,f.issue.key);
  const panel=await f.invoke();
  assert.equal(proposed.handoffStatus,'proposed');
  assert.equal(proposed.commentId,panel.commentId);
  assert.equal(proposed.proposal,panel.plan);
  assert.equal(proposed.acceptedAt,undefined);
  assert.match(proposed.text,/PROJ-88/);
  const accepted=await f.invoke('qa',panel.version);
  const brief=await relayBrief(f.client,reader,'https://example.atlassian.net/browse/'+f.issue.key);
  assert.equal(brief.handoffStatus,'accepted');
  assert.equal(brief.acceptedAt,accepted.acceptedAt);
  assert.match(brief.text,/Accepted by Sam/);
  assert.doesNotMatch(JSON.stringify(brief),/sourceId|accountId|canAccept|Upgrade payment SDK|relay-accepted-/);
  assert.equal(f.writes,1);
});

test('a timestamp-only change prompts recheck without leaking a historical proposal',async()=>{
  const f=await setup();
  const h=await f.invoke();
  await f.invoke('qa',h.version);
  f.issue.fields.updated='2026-12-18T01:00:00Z';
  const brief=await relayBrief(f.client,f.store,f.issue.key);
  assert.equal(brief.handoffStatus,'recheck');
  assert.equal(brief.proposal,undefined);
  assert.equal(brief.acceptedAt,undefined);
  assert.equal(brief.blockers[0].key,'PROJ-88');
  assert.doesNotMatch(brief.text,/Android|Accepted by/);
});

test('a reassignment between comment and acceptance reads suppresses stale ownership',async()=>{
  const f=await setup();
  const h=await f.invoke();
  await f.invoke('qa',h.version);
  const reader={get:async key=>{
    if(key.startsWith('relay-accepted-'))f.issue.fields.assignee={accountId:'second',displayName:'Lee'};
    return f.store.get(key);
  }};
  const brief=await relayBrief(f.client,reader,f.issue.key);
  assert.equal(brief.handoffStatus,'recheck');
  assert.equal(brief.assignee,'Lee');
  assert.doesNotMatch(brief.text,/Sam|Android/);
});

test('missing handoff, denied Jira access and malformed keys never produce a verified brief',async()=>{
  const f=await setup();
  f.client.latestComment=async()=>null;
  const brief=await relayBrief(f.client,f.store,f.issue.key);
  assert.equal(brief.handoffStatus,'unverified');
  assert.match(brief.text,/PROJ-88/);
  f.client.getIssueRaw=async()=>{throw Error('denied');};
  await assert.rejects(relayBrief(f.client,f.store,f.issue.key),/denied/);
  assert.equal((await relayBrief(f.client,f.store,'')).kind,'usage');
  assert.equal((await f.invoke(null,'fake')).ok,false);
});

test('only one window can post a reviewed revision, including when the Jira reply is lost',async()=>{
  for(const lost of [false,true]){
    const issue=badIssue(),db=new Map(),plan='Android 5% only';
    let writes=0;
    const store={set:async(key,value,opts)=>{
      assert.equal(opts.keyPolicy,'FAIL_IF_EXISTS');
      if(db.has(key))throw Error('already claimed');
      db.set(key,{value,ttl:opts.ttl});
    }};
    const client={getIssueRaw:async()=>structuredClone(issue),addComment:async()=>{
      writes++;
      if(lost)throw Error('timeout after Jira wrote the comment');
      return '701';
    }};
    const {revision}=await relayReview(client,issue.key,{plan});
    const post=()=>relayReview(client,issue.key,{plan,revision},true,store);
    const attempts=await Promise.allSettled([post(),post()]);
    assert.equal(writes,1);
    assert.equal(attempts.filter(a=>a.value?.ok).length,lost?0:1);
    assert.equal((await post()).ok,false);
    assert.equal(writes,1);
    assert.equal(db.size,1);
    assert.deepEqual([...db.values()][0].ttl,{unit:'MINUTES',value:2});
    assert.doesNotMatch(JSON.stringify([...db]),/Android|PROJ-/);
    issue.fields.updated='2026-12-20T00:00:00Z';
    assert.equal((await post()).ok,false);
    assert.equal(db.size,1);
    const next=await relayReview(client,issue.key,{plan});
    const failed=await relayReview(client,issue.key,{plan,revision:next.revision},true,{set:async()=>{throw Error('offline');}});
    assert.equal(failed.ok,false);
    assert.equal(writes,1);
  }
});

test('refresh observes another account accepting without a Jira edit or a second write', async()=>{
  const f=await setup(), calls=[];
  let state;
  const room=makeRoom(action=>{calls.push(action);return f.invoke('host');},s=>state=s,()=>{});
  await room.checkHandoff();
  const first=state.handoff;
  assert.equal(first.acceptedAt,null);
  const accepted=await f.invoke('qa',first.version);
  assert.equal(accepted.sourceId,first.sourceId);
  await room.refresh();
  assert.equal(state.handoff.acceptedAt,accepted.acceptedAt);
  assert.equal(state.handoff.canAccept,false);
  assert.deepEqual(calls,['readHandoff','readHandoff']);
  assert.equal(f.writes,1);
});

test('refresh invalidates the old accept button and never selects a replacement on its own',async()=>{
  const f=await setup(), calls=[];
  let state;
  const room=makeRoom(action=>{calls.push(action);return f.invoke();},s=>state=s,()=>{});
  await room.checkHandoff();
  const first=state.handoff;
  assert.ok(first.canAccept);
  f.invoke=(await setup({id:'103'})).invoke;
  const updating=room.refresh();
  assert.equal(state.handoff,null);
  await updating;
  await room.checkHandoff(first);
  assert.equal(state.handoff,null);
  assert.match(state.notice,/fresh check/);
  assert.deepEqual(calls,['readHandoff','readHandoff']);
  await room.checkHandoff();
  assert.notEqual(state.handoff.version,first.version);
});

test('handoff refresh clears obsolete proposals on reassignment and lost access',async()=>{
  for(const lost of [false,true]){
    const f=await setup();
    let state;
    const room=makeRoom(()=>f.invoke(),s=>state=s,()=>{});
    await room.checkHandoff();
    if(lost)f.client.getIssueRaw=async()=>{throw Error('403');};
    else f.issue.fields.assignee={accountId:'new',displayName:'Taylor'};
    await room.refresh();
    assert.equal(state.handoff,null);
    if(lost)assert.equal(state.evidence,null);
    else assert.equal(state.evidence.assignee,'Taylor');
  }
});

test('a receipt returning after new speech cannot bring back an earlier proposal',async()=>{
  const f=await setup(), delayed=Promise.withResolvers();
  let state,reads=0;
  const room=makeRoom(()=>++reads===1?f.invoke():delayed.promise,s=>state=s,()=>{});
  await room.checkHandoff();
  const updating=room.refresh();
  room.accept('Wait, hold both platforms.');
  delayed.resolve(await f.invoke());
  await updating;
  assert.equal(state.handoff,null);
  assert.equal(state.turns.length,1);
  assert.equal(state.refreshing,false);
});

test('a local correction during acceptance survives a late success or lost reply without reopening the old plan',async()=>{
  for(const confirmed of [true,false]){
    const f=await setup(),late=Promise.withResolvers();
    let state,writes=0;
    const room=makeRoom(op=>{
      if(op==='readHandoff')return f.invoke();
      assert.equal(op,'acceptHandoff');
      writes++;
      return late.promise;
    },s=>state=s,()=>{});
    await room.checkHandoff();
    const first=state.handoff;
    const pending=room.checkHandoff(first);
    room.accept('Wait, hold both platforms.');
    assert.equal(state.turns[0]?.text,'Wait, hold both platforms.');
    assert.equal(state.posting,true);
    room.reset();
    await room.checkHandoff(first);
    if(confirmed)late.resolve(await f.invoke('qa',first.version));
    else late.reject(Error('lost response'));
    await pending;
    assert.equal(writes,1);
    assert.equal(state.posting,false);
    assert.equal(state.reading,false);
    assert.equal(state.handoff,null);
    assert.equal(state.evidence,null);
    assert.match(state.notice,confirmed?/earlier proposal/:/unconfirmed/);
    assert.equal(state.turns[0].text,'Wait, hold both platforms.');
    await room.checkHandoff();
    assert.equal(state.handoff,null);
    assert.equal(Boolean((await f.invoke()).acceptedAt),confirmed);
  }
});

test('questions and acknowledgments during acceptance keep the original receipt and lock',async()=>{
  const f=await setup(),late=Promise.withResolvers();
  let state;
  const calls=[];
  const room=makeRoom(op=>{
    calls.push(op);
    return op==='readHandoff'?f.invoke():late.promise;
  },s=>state=s,()=>{});
  await room.checkHandoff();
  const first=state.handoff,pending=room.checkHandoff(first);
  room.accept('Hey Relay, what is blocking us?');
  room.accept('Who owns it?');
  room.accept('Yes.');
  await room.checkHandoff(first);
  assert.equal(state.accepting,true);
  late.resolve(await f.invoke('qa',first.version));
  await pending;
  assert.equal(state.query.topic,'owner');
  assert.equal(state.turns.length,3);
  assert.equal(state.evidence.assignee,state.handoff.assignee);
  const {answer}=await import('../src/live/dialogue.js');
  assert.match(answer(state.evidence,state.query.topic,false,state.handoff,state.sourceId),/accepted.*comment/);
  assert.ok(state.handoff.acceptedAt);
  assert.equal(state.refreshing,false);
  assert.equal(state.posting,false);
  assert.deepEqual(calls,['readHandoff','acceptHandoff']);
});

test('publication records the Forge request time and protects an unseen handoff without blocking withdrawal',async t=>{
  let clock=1000;
  t.mock.method(Date,'now',()=>clock);
  const earlier=await setup();
  clock=2000;
  const newer=await setup({id:'103'});
  const first=await earlier.invoke(),second=await newer.invoke();
  assert.equal(first.submittedAt,1000);
  assert.equal(second.submittedAt,2000);
  let state,receipt=first;
  const room=makeRoom(()=>receipt,s=>state=s,()=>{});
  room.deskRevision(1500);
  await room.checkHandoff();
  assert.equal(state.handoff,null);
  receipt=second;
  await room.checkHandoff();
  assert.equal(state.handoff.version,second.version);
  assert.equal(state.handoff.canAccept,true);
  room.reset();
  receipt=await earlier.invoke('host');
  room.deskRevision(1500);
  await room.checkHandoff();
  assert.equal(state.handoff.canWithdraw,true);
  assert.equal(state.handoff.canAccept,false);
});

test('a revision during the very first read blocks the unseen old version in either response order',async()=>{
  for(const slowFirst of [true,false]){
    const f=await setup(),pending=Promise.withResolvers();
    let state,reads=0;
    const first=await f.invoke();
    const room=makeRoom(op=>{
      assert.equal(op,'readHandoff');
      return ++reads===1?pending.promise:first;
    },s=>state=s,()=>{});
    const reading=room.checkHandoff();
    room.deskRevision(Date.now());
    if(!slowFirst){pending.resolve(first);await reading;}
    await room.checkHandoff();
    if(slowFirst){pending.resolve(first);await reading;}
    assert.equal(state.handoff,null);
    assert.match(state.notice,/changed/);
    assert.equal(state.reading,false);
    await room.checkHandoff(first);
    assert.equal(reads,2);
  }
});

test('a desk change only allows a strictly newer receiver proposal, with session-local scope',async()=>{
  const f=await setup();
  const receipt=await f.invoke();
  let state,submittedAt;
  const room=makeRoom(()=>({...receipt,submittedAt}),s=>state=s,()=>{});
  room.deskRevision(2500);
  room.deskRevision(2000);
  for(submittedAt of [undefined,null,NaN,2001,2500]){
    await room.checkHandoff();
    assert.equal(state.handoff,null);
  }
  submittedAt=2501;
  await room.checkHandoff();
  assert.equal(state.handoff.canAccept,true);
  room.reset();
  submittedAt=undefined;
  await room.checkHandoff();
  assert.equal(state.handoff.canAccept,true);
});

test('a desk revision blocks rereading the same receiver action but permits a new Jira version',async()=>{
  let f=await setup(),state;
  const room=makeRoom(()=>f.invoke(),s=>state=s,()=>{});
  await room.checkHandoff();
  assert.equal(state.handoff.canAccept,true);
  room.deskRevision();
  await room.checkHandoff();
  assert.equal(state.handoff,null);
  assert.match(state.notice,/changed|Restate/);
  f=await setup({id:'103'});
  await room.checkHandoff();
  assert.equal(state.handoff.commentId,'103');
  assert.equal(state.handoff.canAccept,true);
});

test('the original author can still review a changed plan for withdrawal',async()=>{
  const f=await setup();
  let state;
  const room=makeRoom(()=>f.invoke('host'),s=>state=s,()=>{});
  await room.checkHandoff();
  const version=state.handoff.version;
  room.deskRevision();
  await room.checkHandoff();
  assert.equal(state.handoff.version,version);
  assert.equal(state.handoff.canWithdraw,true);
  assert.equal(state.handoff.canAccept,false);
});

test('a Vivic correction during acceptance retires the earlier receipt even if Jira finishes later',async()=>{
  for(const confirmed of [true,false]){
    const f=await setup(), delayed=Promise.withResolvers();
    let state,writes=0;
    const room=makeRoom((op,args)=>{
      if(op==='readHandoff')return f.invoke();
      assert.equal(op,'acceptHandoff');
      writes++;
      return delayed.promise;
    },s=>state=s,()=>{});
    await room.checkHandoff();
    const previous=state.handoff;
    const pending=room.checkHandoff(previous);
    room.deskRevision();
    await room.checkHandoff(previous);
    assert.equal(writes,1);
    assert.equal(state.posting,true);
    if(confirmed)delayed.resolve(await f.invoke('qa',previous.version));
    else delayed.reject(Error('lost response'));
    await pending;
    assert.equal(state.handoff,null);
    assert.equal(state.evidence,null);
    assert.equal(state.posting,false);
    assert.equal(state.accepting,false);
    assert.match(state.notice,confirmed?/earlier proposal/:/unconfirmed/);
    assert.match(state.notice,/Restate/);
    await room.checkHandoff();
    assert.equal(state.handoff,null);
    assert.equal(writes,1);
  }
});

test('the posting room reads only its own receipt, without accepting it or losing the transcript',async()=>{
  const f=await setup();
  let state,reads=0,latest=await f.invoke('host');
  const room=makeRoom(async action=>{
    if(action==='reviewRelay')return {ok:true,review:{},revision:'v1'};
    if(action==='postRelay')return f.posted;
    assert.equal(action,'readHandoff');
    reads++;
    return latest;
  },s=>state=s,()=>{});
  room.accept('Android 5%, pause at 1% errors');
  await room.select(1);
  await room.post(state.checked);
  assert.equal(state.receiptTurn,1);
  assert.equal(reads,1);
  assert.equal(state.handoff.commentId,f.posted.commentId);
  assert.equal(state.turns.length,1);
  assert.equal(state.handoff.canAccept,false);
  await f.invoke('qa',latest.version);
  latest=await f.invoke('host');
  await room.refresh();
  assert.ok(state.handoff.acceptedAt);
  latest={...latest,commentId:'other'};
  await room.checkHandoff();
  assert.equal(state.handoff,null);
  assert.match(state.notice,/no longer/);
  room.deskRevision();
  await room.checkHandoff();
  assert.equal(state.receiptTurn,null);
  assert.equal(reads,3);
});

test('the proposer loses a receipt after reassignment, access loss or comment replacement',async()=>{
  for(const change of [
    f=>{f.issue.fields.assignee={accountId:'second',displayName:'Lee'};},
    f=>{f.client.getIssueRaw=async()=>{throw Error('403');};},
    f=>{f.comment.id='103';}
  ]){
    const f=await setup(),calls=[];
    let state;
    const room=makeRoom(action=>{calls.push(action);return f.invoke('host');},s=>state=s,()=>{});
    await room.checkHandoff();
    const first=state.handoff;
    assert.equal(first.canAccept,false);
    assert.equal(first.acceptedAt,null);
    assert.equal((await f.invoke('host',first.version)).ok,false);
    change(f);
    await room.refresh();
    assert.equal(state.handoff,null);
    assert.match(state.notice,/fresh check/);
    assert.equal(JSON.stringify(state).includes(first.version),false);
    assert.equal(JSON.stringify(state).includes('Android'),false);
    await room.checkHandoff();
    assert.equal(state.handoff,null);
    assert.deepEqual(calls,['readHandoff','readHandoff','readHandoff']);
    assert.equal(f.writes,1);
  }
});

test('an in-flight readback by the initiator is dropped when the version is replaced and the old reply arrives late',async()=>{
  const f=await setup(),late=Promise.withResolvers();
  let state,reads=0;
  const stale=await f.invoke('host');
  const room=makeRoom(()=>++reads===1?late.promise:f.invoke('host'),s=>state=s,()=>{});
  const reading=room.checkHandoff();
  assert.equal(state.reading,true);
  f.invoke=(await setup({id:'103'})).invoke;
  room.deskRevision();
  assert.equal(state.reading,false);
  late.resolve(stale);
  await reading;
  assert.equal(state.handoff,null);
  assert.equal(state.receiptTurn,null);
  assert.equal(state.accepting,false);
  assert.equal(state.posting,false);
  assert.match(state.notice,/Restate/);
  await room.checkHandoff();
  assert.equal(reads,2);
  assert.notEqual(state.handoff.version,stale.version);
  assert.equal(state.handoff.version,(await f.invoke('host')).version);
  assert.equal(state.handoff.canAccept,false);
});

test('a local correction leaves Jira intact until the author withdraws the pinned earlier receipt',async()=>{
  const f=await setup();
  const host=await f.invoke('host'), actions=[];
  const waiting=Promise.withResolvers();
  let state;
  const room=makeRoom(async(action,args)=>{
    actions.push(action);
    if(action==='reviewRelay')return {ok:true,review:{},revision:'v1'};
    if(action==='postRelay')return f.posted;
    if(action==='readHandoff')return {...host};
    assert.equal(action,'withdrawHandoff');
    assert.deepEqual(args,{version:host.version});
    return waiting.promise;
  },s=>state=s,()=>{});
  room.accept('Android 5%, pause at 1% errors');
  await room.select(1);
  await room.post(state.checked);
  const stale=state.handoff;
  room.accept('Wait, hold both platforms.');
  await room.withdraw(stale);
  assert.deepEqual(actions,['reviewRelay','postRelay','readHandoff']);
  await room.checkHandoff(null,true);
  const pinned=state.handoff;
  assert.equal(pinned.commentId,state.receipt);
  const pending=room.withdraw(pinned);
  room.reset();
  await room.withdraw(pinned);
  assert.equal(state.posting,true);
  waiting.resolve({ok:true,withdrawn:true,commentId:pinned.commentId,version:pinned.version});
  await pending;
  assert.equal(actions.filter(a=>a==='withdrawHandoff').length,1);
  assert.equal(state.handoff,null);
  assert.equal(state.posting,false);
  assert.match(state.notice,/withdrawn/);
  assert.equal(state.turns.length,2);
  assert.match(state.turns[0].text,/hold both/);
});

test('a lost or mismatched withdrawal response never reports success or retries',async()=>{
  const f=await setup();
  for(const response of [null,{ok:true,withdrawn:true,commentId:'other',version:'old'}]){
    let state,writes=0;
    const room=makeRoom(async action=>{
      if(action==='readHandoff')return f.invoke('host');
      writes++;
      if(!response)throw Error('offline');
      return response;
    },s=>state=s,()=>{});
    await room.checkHandoff();
    await room.withdraw(state.handoff);
    assert.equal(writes,1);
    assert.match(state.notice,/unconfirmed/);
    assert.equal(state.posting,false);
    assert.equal(state.handoff,null);
  }
});

test('an outdated receipt offers withdrawal only, never acceptance',async()=>{
  let state;
  const calls=[];
  const room=makeRoom(async(action,payload)=>{
    calls.push(action);
    if(action==='readHandoff')return {ok:false,kind:'recheck',message:'Outdated',
      retirement:{commentId:'88',stale:true,canWithdraw:true,version:'retire'}};
    assert.equal(action,'withdrawHandoff');
    assert.deepEqual(payload,{version:'retire'});
    return {ok:true,withdrawn:true,commentId:'88',version:'retire'};
  },s=>state=s,()=>{});
  await room.checkHandoff();
  assert.equal(state.handoff,null);
  assert.equal(state.retirement.stale,true);
  await room.checkHandoff(state.retirement);
  assert.deepEqual(calls,['readHandoff']);
  await room.withdraw(state.retirement);
  assert.match(state.notice,/withdrawn/);
  assert.deepEqual(calls,['readHandoff','withdrawHandoff']);
});

test('refresh restores only a newly verified withdrawal for the same outdated comment',async()=>{
  const token={version:'withdraw-v1',commentId:'88',stale:true,canWithdraw:true};
  const stale=()=>({ok:false,kind:'recheck',message:'Outdated',evidence:{key:'QA-1'},
    sourceId:'snapshot',retirement:{...token}});
  for(const [result,restore] of [
    [stale(),true],
    [{...stale(),retirement:{...token,version:'other'}},false],
    [{...stale(),retirement:{...token,commentId:'89'}},false],
    [{...stale(),retirement:{...token,canWithdraw:false}},false],
    [{...stale(),sourceId:'new'},false],
    [{ok:false},false],
    [{...stale(),ok:true,canAccept:true,plan:'Different plan'},false]
  ]){
    let state,finish;
    const calls=[];
    const room=makeRoom(async name=>{
      calls.push(name);
      if(calls.length===1)return stale();
      return new Promise(resolve=>finish=resolve);
    },s=>state=s,()=>{});
    await room.checkHandoff();
    const old=state.retirement;
    const pending=room.refresh();
    assert.equal(state.retirement,null);
    await room.withdraw(old);
    finish(result);
    await pending;
    assert.deepEqual(calls,['readHandoff','readHandoff']);
    assert.equal(state.handoff,null);
    assert.deepEqual(state.retirement,restore?token:null);
    assert.notEqual(state.retirement,old);
    await room.withdraw(old);
    assert.equal(calls.length,2);
  }
});


test('automatic post readback rejects an unrelated, altered or unverified receipt without retrying the write',async()=>{
  for(const change of [{commentId:'103'},{plan:'Both at 25%'},{canWithdraw:false},{ok:false},null]){
    const f=await setup(),host=await f.invoke('host'),calls=[];
    let state;
    const room=makeRoom(async op=>{
      calls.push(op);
      if(op==='reviewRelay')return {ok:true,review:{},revision:'r'};
      if(op==='postRelay')return f.posted;
      if(change===null)throw Error('timeout');
      return {...host,...change};
    },s=>state=s,()=>{});
    room.accept(host.plan);
    await room.select(1);
    await room.post(state.checked);
    assert.deepEqual(calls,['reviewRelay','postRelay','readHandoff']);
    assert.equal(state.handoff,null);
    assert.equal(state.receipt,f.posted.commentId);
    assert.equal(state.posting,false);
    assert.match(state.notice,/comment|Jira/i);
  }
});

test('a correction during automatic readback retains the posted ID but retires pending actions',async()=>{
  const f=await setup(),host=await f.invoke('host'),late=Promise.withResolvers();
  let state;
  const room=makeRoom(async op=>op==='reviewRelay'?{ok:true,review:{},revision:'r'}:
    op==='postRelay'?f.posted:late.promise,s=>state=s,()=>{});
  room.accept(host.plan);
  await room.select(1);
  const pending=room.post(state.checked);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.reading,true);
  assert.equal(state.posting,false);
  room.accept('Wait, cancel the rollout.');
  late.resolve(host);
  await pending;
  assert.equal(state.receipt,f.posted.commentId);
  assert.equal(state.receiptTurn,null);
  assert.equal(state.handoff,null);
  assert.equal(state.turns.length,2);
});

test('posting without an index never looks up a previous proposal',async()=>{
  const calls=[];
  let state;
  const room=makeRoom(async op=>{
    calls.push(op);
    return op==='reviewRelay'?{ok:true,review:{},revision:'r'}:
      {ok:true,commentId:'105',indexed:false};
  },s=>state=s,()=>{});
  room.accept('Both at 25%');
  await room.select(1);
  await room.post(state.checked);
  assert.deepEqual(calls,['reviewRelay','postRelay']);
  assert.equal(state.receipt,'105');
  assert.equal(state.receiptTurn,null);
  assert.equal(state.handoff,null);
  assert.match(state.notice,/tracking unavailable/);
});


test('acknowledgments and playback controls keep both initial and refreshed handoff reads alive',async()=>{
  for(const initial of [true,false]){
    const f=await setup(),late=Promise.withResolvers();
    let state,reads=0;
    const room=makeRoom(op=>{
      assert.equal(op,'readHandoff');
      if(++reads===1 && !initial)return f.invoke();
      return late.promise;
    },s=>state=s,()=>{});
    if(!initial)await room.checkHandoff();
    const previous=state.handoff;
    const waiting=initial?room.checkHandoff():room.refresh();
    room.accept('Yes.');
    room.accept('Stop.');
    assert.equal(state.handoff,null);
    late.resolve(await f.invoke());
    await waiting;
    assert.equal(state.handoff?.commentId,f.posted.commentId);
    assert.notEqual(state.handoff,previous);
    assert.equal(state.query,null);
    assert.equal(state.handoff.canAccept,true);
  }
});

test('an ownership question during posted readback checks the same receipt without another post',async()=>{
  const f=await setup(),host=await f.invoke('host'),late=Promise.withResolvers(),calls=[];
  let state;
  const room=makeRoom(op=>{
    calls.push(op);
    if(op==='reviewRelay')return {ok:true,review:{},revision:'rev'};
    if(op==='postRelay')return f.posted;
    return calls.length===3?late.promise:f.invoke('host');
  },s=>state=s,()=>{});
  room.accept(host.plan);
  await room.select(1);
  const posting=room.post(state.checked);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(state.reading,true);
  await f.invoke('qa',host.version);
  await room.accept('Hey Relay, who owns it?');
  late.resolve(host);
  await posting;
  assert.equal(state.query.topic,'owner');
  assert.ok(state.handoff?.acceptedAt);
  assert.equal(state.handoff.commentId,host.commentId);
  assert.deepEqual(calls,['reviewRelay','postRelay','readHandoff','readHandoff']);
  assert.equal(f.writes,1);
});

test('overlapping follow-ups can refresh a pinned version but cannot switch it or revive it after correction',async()=>{
  for(const change of ['none','replace','correct']){
    const f=await setup(),late=Promise.withResolvers(),calls=[];
    let state;
    const room=makeRoom(op=>{
      calls.push(op);
      return calls.length===2?late.promise:f.invoke();
    },s=>state=s,()=>{});
    await room.checkHandoff();
    const initial=state.handoff;
    const first=room.accept('Hey Relay, what is blocking us?');
    if(change==='replace')f.invoke=(await setup({id:'103'})).invoke;
    if(change==='correct')room.accept('Wait, cancel the rollout.');
    await room.accept('Hey Relay, who owns it?');
    late.resolve(initial);
    await first;
    assert.equal(state.query.topic,'owner');
    assert.equal(state.evidence.assignee,'Sam');
    assert.equal(calls[2],change==='correct'?'meetingEvidence':'readHandoff');
    if(change==='none')assert.equal(state.handoff?.version,initial.version);
    else assert.equal(state.handoff,null);
    assert.notEqual(state.handoff,initial);
    assert.equal(state.refreshing,false);
  }
});

test('refresh during initial handoff lookup discards a late actionable response',async()=>{
  const f=await setup(),late=Promise.withResolvers(),calls=[];
  let state;
  const room=makeRoom(op=>{
    calls.push(op);
    return calls.length===1?late.promise:{ok:false,kind:'recheck',message:'Permissions changed.'};
  },s=>state=s,()=>{});
  const lookup=room.checkHandoff();
  await room.refresh();
  late.resolve(await f.invoke());
  await lookup;
  assert.equal(state.handoff,null);
  assert.equal(state.notice,'Permissions changed.');
  assert.deepEqual(calls,['readHandoff','readHandoff']);
});

test('importing questions during pinned refresh cannot restore a prior meeting receipt',async()=>{
  const f=await setup(),late=Promise.withResolvers();
  let state,first=true;
  const room=makeRoom(()=>{if(first){first=false;return f.invoke();}return late.promise;},s=>state=s,()=>{});
  await room.checkHandoff();
  const refresh=room.refresh();
  room.importEvents(JSON.stringify({action:'input.transcript.done',data:{turn:'u1',text:'Hey Relay, who owns it?'}}));
  late.resolve(await f.invoke());
  await refresh;
  assert.equal(state.handoff,null);
  assert.equal(state.refreshing,false);
  assert.equal(state.turns[0].kind,'question');
});

test('a separate stop condition requires selecting both turns and produces one verifiable handoff',async()=>{
  const f=await setup({seed:false}),calls=[];
  let state;
  const room=makeRoom((op,payload)=>{
    calls.push([op,payload]);
    if(op==='readHandoff')return f.invoke('host');
    return relayReview(f.client,f.issue.key,payload,op==='postRelay',f.store);
  },s=>state=s,()=>{});
  const scope='Wait, Android only at 5%. Hold iOS.',limit='Stop if errors reach 1%.';
  room.accept('Both platforms at 25%.');
  room.accept(scope);
  await room.select(2);
  const stale=state.checked;
  room.accept('Sounds good.');
  room.accept(limit);
  await room.post(stale);
  for(const args of [[1],[2],[4],[4,1]])await room.select(...args);
  assert.equal(calls.length,1);
  await room.select(4,2);
  assert.equal(state.selected.text,scope+' '+limit);
  assert.equal(state.turns[0].text,limit);
  assert.equal(calls[1][1].plan,scope+' '+limit);
  const snapshot=state.checked;
  await Promise.all([room.post(snapshot),room.post(snapshot)]);
  assert.equal(f.writes,1);
  assert.equal(state.handoff.plan,scope+' '+limit);
  assert.equal(state.handoff.canAccept,false);
  const b=await f.invoke();
  assert.equal(b.plan,state.handoff.plan);
  await f.invoke('qa',b.version);
  await room.refresh();
  assert.ok(state.handoff.acceptedAt);
  assert.equal(f.writes,1);
});
