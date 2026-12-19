import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom} from '../src/live/room.js';
import {duringPlayback,intent,answer} from '../src/live/dialogue.js';
import {localVoice,speechBlocked} from '../src/live/voice.js';

test('Jira can allow microphone while denying local speech recognition',()=>{
  const policy={features:()=>['microphone','on-device-speech-recognition'],allowsFeature:name=>name==='microphone'};
  assert.equal(speechBlocked({featurePolicy:policy}),true);
  assert.equal(speechBlocked({permissionsPolicy:{...policy,features:()=>['microphone']}}),false);
  assert.equal(speechBlocked({}),false);
  assert.equal(intent('Hey Relay, what is blocking us?',false),intent('Relay, what is blocking us?',false));
  assert.equal(intent('Really, what is blocking us?',false),null);
});

const evidence={key:'APP-7',assignee:'Unassigned',status:'Open',pending:[{key:'APP-3',status:'Testing'}]};
const result={ok:true,sourceId:'before',evidence};
function setup(read=()=>result){
  let state,clock=1000,stops=0;
  const calls=[];
  const room=makeRoom((name,args)=>{
    calls.push([name,args]);
    if(name==='meetingEvidence')return read();
    if(name==='reviewRelay')return {...result,revision:'preview',review:{...evidence,plan:args.plan}};
    throw Error('Unexpected write');
  },s=>state=s,()=>stops++,()=>clock);
  return {room,calls,get state(){return state;},get stops(){return stops;},advance:n=>clock+=n};
}

test('partial barge-in ignores long acknowledgments, suppresses own echo and yields on a correction',()=>{
  const spoken='Blocked by APP-3. Which dependency must clear before this plan can proceed?';
  for(const fragment of ['嗯','嗯，那','嗯，那还挺好','嗯，那还挺好的','Sounds','Sounds good.','行吧','对啊','谢谢','没问','没问题','I ag','I agree','Thank you']){
    assert.equal(duringPlayback(fragment,spoken,false),'keep');
  }
  assert.equal(duringPlayback('Which dependency must clear',spoken,true),'echo');
  for(const fragment of ['等等','Wait','停','Hold on','Who owns it?','没问题？','I agree, but stop the release','行吧，暂停发布'])assert.equal(duringPlayback(fragment,spoken,false),'stop');
});

test('speech engine cancels on partial correction, finalizes only once, filters trailing playback',async()=>{
  const finals=[],spoken=[],partial=[];
  let engine,cancelled=0;
  class Recognition{
    processLocally=false;
    static async available(){return 'available';}
    start(){engine=this;this.onstart();}
  }
  const host={SpeechRecognition:Recognition,SpeechSynthesisUtterance:class{},
    speechSynthesis:{cancel(){cancelled++;},speak:u=>spoken.push(u),getVoices:()=>[{localService:true,lang:'en-US'}]}};
  const v=localVoice(host,{onStatus(){},onFinal:t=>finals.push(t),onPartial:t=>partial.push(t)});
  await v.start('en-US');
  const send=(text,isFinal,index=0)=>engine.onresult({resultIndex:index,results:{length:index+1,[index]:{0:{transcript:text},isFinal}}});
  v.read('Blocked by APP-3. Which dependency must clear?','en-US');
  spoken[0].onstart();
  send('Sounds good',false);
  assert.equal(cancelled,0);
  send('Wait',false);
  assert.equal(cancelled,1);
  assert.equal(partial.at(-1),'Wait');
  assert.deepEqual(finals,[]);
  send('Wait, Android only.',true);
  send('Wait, Android only.',true);
  send('Which dependency must clear?',true,1);
  assert.deepEqual(finals,['Wait, Android only.']);
});

test('direct request and unaddressed follow-up recheck only the issue, preserving the preview',async()=>{
  const f=setup();
  f.room.accept('Both at 25%');
  await f.room.select(1);
  const before=f.state.checked;
  await f.room.accept('Relay, what’s blocking us?');
  assert.equal(answer(f.state.evidence,f.state.query.topic,false),'Blocked by APP-3 · Testing');
  f.room.accept('嗯，那还挺好的');
  f.advance(29000);
  await f.room.accept('Who owns it?');
  assert.equal(answer(f.state.evidence,f.state.query.topic,false),'APP-7 is unassigned.');
  assert.equal(f.state.checked,before);
  assert.deepEqual(f.calls.slice(1),[['meetingEvidence',{}],['meetingEvidence',{}]]);
  f.advance(30001);
  await f.room.accept('Who owns it?');
  assert.equal(f.state.query,null);
  assert.equal(f.calls.length,3);
});

test('an unrelated question cannot wake Relay, a new statement retires late answers',async()=>{
  const pending=Promise.withResolvers();
  const f=setup(()=>pending.promise);
  f.room.accept('Who owns it?');
  assert.equal(f.calls.length,0);
  const old=f.room.accept('助手，查一下阻塞项');
  assert.equal(f.state.query.topic,'blockers');
  f.room.accept('等等，改为 5%');
  pending.resolve(result);
  await old;
  assert.equal(f.state.query,null);
  assert.equal(f.state.evidence.key,'APP-7');
  assert.equal(f.state.turns[0].kind,'correction');
  assert.equal(intent('谁负责？',false),null);
  assert.equal(intent('谁负责？',true),'owner');
  assert.equal(intent('Relay, post this now!',true),null);
});

test('stop is playback control only and cannot be selected for posting',async()=>{
  const f=setup();
  f.room.accept('Wait, Android only.');
  await f.room.select(1);
  const stops=f.stops,before=f.state.checked;
  f.room.accept('Stop.');
  assert.equal(f.stops,stops+1);
  await f.room.select(2);
  assert.equal(f.state.checked,before);
  assert.equal(f.calls.length,1);
});

test('VIVIC import orders finals, skips output and old commands, and never calls Jira by itself',()=>{
  const f=setup();
  const event=(turn,text)=>({action:'input.transcript.done',data:{text,turn}});
  const rows=[event('u201','Wait, 5%'),event('u198','25%'),event('u202','Stop.'),
    {action:'output.transcript.done',data:{text:'Not a user'}},event('u203','Relay, who owns it?')];
  f.room.importEvents(rows.map(x=>JSON.stringify(x)).join('\n'));
  assert.equal(f.calls.length,0);
  assert.equal(f.state.query,null);
  assert.deepEqual(f.state.turns.filter(t=>t.invalidates&&!t.replacedBy).map(t=>t.text),['Wait, 5%']);
  assert.equal(f.state.turns.at(-1).replacedBy,201);
  f.room.accept('Okay');
  assert.equal(f.state.turns[0].index,204);
  assert.throws(()=>f.room.importEvents('{}'),/Clear/);
});

test('invalid imports leave a clean session and do not overwrite previous meetings',()=>{
  const f=setup();
  for(const data of ['not events','{}','{"action":"input.transcript.done","data":{}}','{'.repeat(12001)]){
    assert.throws(()=>f.room.importEvents(data));
    assert.equal(f.state.turns.length,0);
  }
  const tooLate=JSON.stringify({action:'input.transcript.done',data:{turn:'u999999999',text:'Release at 25%.'}});
  assert.throws(()=>f.room.importEvents(tooLate),/Turn numbers/);
  f.room.accept('Wait, Android only at 5%.');
  assert.equal(f.state.turns[0].index,1);
  assert.equal(f.state.turns[0].text,'Wait, Android only at 5%.');
});

test('a partial interruption followed by a near-echo final cannot preserve an old review',async()=>{
  let engine;
  class Recognition{
    processLocally=false;
    static async available(){return 'available';}
    start(){engine=this;this.onstart();}
  }
  const host={SpeechRecognition:Recognition,SpeechSynthesisUtterance:class{},
    speechSynthesis:{cancel(){},speak(){},getVoices:()=>[{localService:true,lang:'en-US'}]}};
  const f=setup();
  f.room.accept('Android 25%');
  await f.room.select(1);
  const previous=f.state.checked;
  const v=localVoice(host,{onStatus(){},onPartial(){},onFinal:t=>f.room.accept(t),onUnfinished:f.room.unfinished});
  await v.start('en-US');
  v.read('Blocked by APP-3. Which dependency must clear before this plan can proceed?','en-US');
  const send=(text,isFinal)=>engine.onresult({resultIndex:0,results:[{0:{transcript:text},isFinal}]});
  send('Wait',false);
  send('Blocked by APP-4 instead',true);
  v.stop();
  await f.room.post(previous);
  assert.equal(f.state.checked,null);
  assert.equal(f.calls.length,1);
});

test('long acknowledgments leave a follow-up open and an explicit new question takes the floor',async()=>{
  const f=setup();
  await f.room.accept('Hey Relay, what is blocking us?');
  await f.room.accept('Yeah, that sounds good to me.');
  assert.equal(f.state.turns[0].kind,'ack');
  assert.equal(f.state.query.topic,'blockers');
  assert.equal(duringPlayback('Who owns it?', 'Who owns it?',true),'echo');
  assert.equal(duringPlayback('Who owns it?', 'We need to confirm who owns it.',true),'stop');
  await f.room.accept('Who owns it?');
  assert.equal(f.state.query.topic,'owner');
  assert.equal(f.calls.length,2);
});

test('a merged acknowledgment and correction retires the old plan without rewriting the quote',async()=>{
  for(const text of ['Okay, wait, Android only at 5%.','Yeah. Actually, Android only at 5%.','嗯，不对，只发安卓 5%。','好的，等等，改成安卓 5%。']){
    const f=setup();
    f.room.accept('Both platforms at 25%.');
    await f.room.select(1);
    assert.ok(f.state.checked);
    f.room.accept(text);
    assert.equal(f.state.turns[0].kind,'correction',text);
    assert.equal(f.state.turns[1].replacedBy,2);
    assert.equal(f.state.checked,null);
    await f.room.select(1);
    assert.equal(f.calls.length,1);
    await f.room.select(2);
    assert.equal(f.calls.at(-1)[1].plan,text);
    assert.equal(duringPlayback(text,'The current release is blocked by APP-3.',false),'stop');
  }
});

test('fallback playback filters the actual summary and its tail, while a correction still interrupts',async()=>{
  let engine,clip;
  const finals=[];
  class Recognition{
    processLocally=false;
    static async available(){return 'available';}
    start(){engine=this;this.onstart();}
  }
  const v=localVoice({SpeechRecognition:Recognition,Audio:class{
    constructor(){clip=this;}
    async play(){this.onplaying();}
    pause(){this.paused=true;}
  }},{onStatus(){},onPartial(){},onFinal:t=>finals.push(t)});
  await v.start('en-US');
  const send=(index,text,isFinal)=>engine.onresult({resultIndex:index,
    results:{length:index+1,[index]:{0:{transcript:text},isFinal}}});
  v.read('Blocked by APP-7.','en-US','blocked');
  send(0,'There are open blocking links.',false);
  assert.ok(!clip.paused);
  send(0,'There are open blocking links. Check the issue and its status on screen.',true);
  assert.deepEqual(finals,[]);
  send(1,'Wait, Android only',false);
  assert.equal(clip.paused,true);
  send(1,'Wait, Android only at 5%.',true);
  send(2,'Check the issue and its status on screen.',true);
  assert.deepEqual(finals,['Wait, Android only at 5%.']);
});

test('a release halt retires earlier plans in live and imported turns, playback controls do not',async()=>{
  for(const halt of ['好的，暂停发布。','Cancel the rollout.','Yes, stop the rollout.','暂停上线','行吧，暂停发布。','I agree, but stop the release.']){
    const turns=['Both at 25%.','Wait, Android 5%.','好的，别念了。',halt];
    const f=setup();
    for(const line of turns.slice(0,3))f.room.accept(line);
    await f.room.select(2);
    assert.ok(f.state.checked);
    f.room.accept(halt);
    assert.equal(f.state.checked,null);
    await f.room.select(2);
    assert.equal(f.calls.length,1);
    const replay=setup();
    replay.room.importEvents(turns.map((text,i)=>JSON.stringify({action:'input.transcript.done',data:{turn:'u'+(i+1),text}})).join('\n'));
    for(const s of [f.state,replay.state]){
      assert.equal(s.turns[1].kind,'control');
      assert.deepEqual(s.turns.filter(t=>t.invalidates&&!t.replacedBy).map(t=>t.text),[halt]);
    }
  }
});

test('imported scope and stop condition remain verbatim across questions and expire together',async()=>{
  const f=setup();
  const turns=['Both platforms at 25%.','更正，安卓只发布 5%。','Who owns it?','错误率达到 1% 就停。'];
  f.room.importEvents(turns.map((text,i)=>JSON.stringify({action:'input.transcript.done',data:{turn:'u'+(i+1),text}})).join('\n'));
  await f.room.select(2);
  assert.equal(f.calls.length,0);
  await f.room.select(4,2);
  assert.equal(f.state.selected.text,turns[1]+' '+turns[3]);
  f.room.accept('Wait, cancel the rollout.');
  await f.room.select(4,2);
  assert.equal(f.state.checked,null);
  assert.equal(f.calls.length,1);
});

test('a combined review never truncates text, crosses a desk revision or includes an unrelated remark',async()=>{
  const f=setup();
  f.room.accept('Android rollout at 5%. '+ 'x'.repeat(370));
  f.room.accept('Pause if checkout errors exceed 1%.');
  await f.room.select(2,1);
  assert.equal(f.calls.length,0);
  f.room.deskRevision();
  f.room.accept('Pause if checkout errors exceed 2%.');
  await f.room.select(3,1);
  assert.equal(f.calls.length,0);
  f.room.accept('Coffee at five.');
  f.room.accept('Stop if errors reach 1%.');
  await f.room.select(5,4);
  assert.equal(f.calls.length,0);
  await f.room.select(5);
  assert.deepEqual(f.calls,[['reviewRelay',{plan:'Stop if errors reach 1%.'}]]);
});

test('multiple stop conditions require a fresh restatement instead of overlapping choices',async()=>{
  for(const first of [['Android release at 5%.','Stop if errors reach 1%.'],['Android release at 5%. Stop if errors reach 1%.']]){
    const f=setup();
    for(const line of [...first,'Pause if errors reach 2%.'])f.room.accept(line);
    for(const args of [[1],[2,1],[2],[3],[3,1]])await f.room.select(...args);
    assert.equal(f.calls.length,0);
    f.room.accept('Correction: Android 5%. Stop if errors reach 2%.');
    await f.room.select(first.length+2);
    assert.equal(f.calls.length,1);
  }
});

test('exclusive rollout supersedes the previous scope and limit without a correction keyword',async()=>{
  for(const revised of ['Android only at 5%. Hold iOS.','仅 Android 5%，iOS 暂缓。','只发安卓 5%。','Android 5% only.']){
    const lines=['Coffee at five.','Both platforms at 25%.','Stop if errors reach 1%.',revised,'Pause if errors reach 2%.'];
    for(const imported of [false,true]){
      const f=setup();
      if(imported)f.room.importEvents(lines.map((text,i)=>JSON.stringify({action:'input.transcript.done',data:{turn:'u'+(i+1),text}})).join('\n'));
      else for(const line of lines)f.room.accept(line);
      for(const args of [[2],[3,2],[3],[4],[5]])await f.room.select(...args);
      assert.equal(f.calls.length,0);
      await f.room.select(5,4);
      await f.room.select(1);
      assert.deepEqual(f.calls.map(c=>c[1].plan),[revised+' '+lines[4],lines[0]]);
    }
  }
});

test('a limit-only correction cannot be reviewed without restating the rollout',async()=>{
  for(const limit of ['Actually, stop if errors reach 2%.','更正，错误率达到 2% 就停。']){
    const f=setup();
    for(const line of ['Android at 5%.','Stop if errors reach 1%.',limit])f.room.accept(line);
    await f.room.select(3);
    assert.equal(f.calls.length,0);
    f.room.accept('Correction: Android 5%. Stop if errors reach 2%.');
    await f.room.select(4);
    assert.equal(f.calls.length,1);
  }
});

test('a late imported correction cannot split the active scope and limit',async()=>{
  const f=setup();
  f.room.importEvents([[1,'Android at 5%.'],[3,'Stop if errors reach 1%.'],[2,'Wait, both at 25%.']]
    .map(([index,text])=>JSON.stringify({action:'input.transcript.done',data:{turn:'u'+index,text}})).join('\n'));
  for(const index of [1,2,3])await f.room.select(index);
  assert.equal(f.calls.length,0);
  await f.room.select(3,1);
  assert.deepEqual(f.calls,[['reviewRelay',{plan:'Android at 5%. Stop if errors reach 1%.'}]]);
});

test('an overlapping playback Stop stays visible but is never a Jira proposal',async()=>{
  const f=setup();
  const lines=['Android at 5%.','Tom, yes.','Stop if errors reach 1%.'];
  f.room.importEvents(lines.map((text,i)=>JSON.stringify({action:'input.transcript.done',data:{
    text,turn:'u'+(i+1),...(i===1?{playback:'stop'}:{})
  }})).join('\n'));
  assert.equal(f.state.turns[1].text,lines[1]);
  await f.room.select(2);
  assert.equal(f.calls.length,0);
  await f.room.select(3,1);
  assert.deepEqual(f.calls,[['reviewRelay',{plan:lines[0]+' '+lines[2]}]]);
});

test('owner answer names only the accepted comment verified against this issue',()=>{
  const issue={key:'APP-7',assignee:'Sam'};
  const h={ok:true,version:'v1',commentId:'82',assignee:'Sam',acceptedAt:'2026-12-19T00:00:00Z',sourceId:'s1'};
  assert.match(answer(issue,'owner',false,h,'s1'),/Sam accepted.*comment 82/);
  assert.match(answer(issue,'owner',true,h,'s1'),/Sam 已接手.*82/);
  for(const change of [{acceptedAt:null},{sourceId:'other'},{assignee:'Lee'},{ok:false},{commentId:null},{version:null}]){
    assert.match(answer(issue,'owner',false,{...h,...change},'s1'),/unconfirmed/);
  }
  assert.match(answer({...issue,appAssignee:true},'owner',false,h,'s1'),/application account/);
});
