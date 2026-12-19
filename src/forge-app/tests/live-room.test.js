import test from 'node:test';
import assert from 'node:assert/strict';
import { localVoice } from '../src/live/voice.js';
import { makeRoom } from '../src/live/room.js';

function fixture(availability='available'){
  const finals=[],partials=[],states=[],engines=[],spoken=[];
  class Recognition {
    processLocally=false;
    constructor(){engines.push(this);}
    static async available({processLocally}) {assert.equal(processLocally,true);return availability;}
    static async install(){return true;}
    start(){assert.equal(this.processLocally,true);this.started=true;this.onstart();}
    abort(){this.aborted=true;this.onend();}
  }
  const host={SpeechRecognition:Recognition,SpeechSynthesisUtterance:class {},
    speechSynthesis:{getVoices:()=>[{localService:false,lang:'en-US'},{localService:true,lang:'en-US'}],
      speak:u=>spoken.push(u),cancel:()=>spoken.push('cancelled')}};
  const voice=localVoice(host,{onFinal:t=>finals.push(t),onPartial:t=>partials.push(t),onStatus:s=>states.push(s)});
  return {voice,finals,partials,states,engines,spoken};
}

test('no speech pack or blocked policy never falls back to network recognition',async()=>{
  for(const status of ['unavailable','downloadable','downloading']){
    const f=fixture(status);
    await f.voice.start('zh-CN');
    assert.equal(f.engines[0].started,undefined);
    assert.equal(f.states.at(-1),status==='downloadable'?'pack':'off');
    if(status==='downloadable'){
      await f.voice.install('zh-CN');
      assert.equal(f.states.at(-1),'off');
      assert.equal(f.engines[0].started,undefined);
    }
  }
});

test('a stopped room cannot start recording when a delayed device check completes',async()=>{
  const f=fixture();
  const pending=f.voice.start('en-US');
  f.voice.stop();
  await pending;
  assert.equal(f.engines[0].started,undefined);
  assert.equal(f.states.at(-1),'off');
});

test('only final speech is accepted once and late microphone callbacks are ignored',async()=>{
  const f=fixture();
  await f.voice.start('en-US');
  const engine=f.engines[0];
  const result=(text,isFinal)=>({resultIndex:0,results:[{0:{transcript:text},isFinal}]});
  engine.onresult(result('Android',false));
  assert.equal(f.partials.at(-1),'Android');
  assert.deepEqual(f.finals,[]);
  engine.onresult(result('Android 5%',true));
  engine.onresult(result('Android 5%',true));
  f.voice.stop();
  engine.onresult(result('late',true));
  assert.equal(engine.aborted,true);
  assert.deepEqual(f.finals,['Android 5%']);
});

test('readback only uses a voice installed on the device',()=>{
  const f=fixture();
  assert.equal(f.voice.read('read','zh-CN'),false);
  assert.equal(f.voice.read('read','en-US'),true);
  assert.equal(f.spoken[0].voice.localService,true);
  f.voice.stop();
  assert.equal(f.spoken[1],'cancelled');
});

test('a correction during Jira lookup invalidates the draft without transmitting other turns',async()=>{
  let state;
  const pending=Promise.withResolvers(),calls=[];
  const room=makeRoom((key,args)=>{calls.push([key,args]);return pending.promise;},s=>state=s,()=>{});
  room.accept('Both at 25%');
  const old=room.select(1);
  room.accept('嗯，那还挺好的');
  room.accept('Which test?');
  assert.equal(state.checking,true);
  room.accept('Wait, Android only at 5%.');
  pending.resolve({ok:true,review:{},revision:'old'});
  await old;
  assert.equal(state.checked,null);
  assert.equal(state.selected,null);
  assert.deepEqual(calls,[['reviewRelay',{plan:'Both at 25%'}]]);
});

test('an old preview or double click never issues a second write',async()=>{
  let state,writes=0;
  const invoke=async key=>key==='reviewRelay'?{ok:true,review:{},revision:'r'}:{ok:true,commentId:++writes};
  const room=makeRoom(invoke,s=>state=s,()=>{});
  room.accept('Android only');
  await room.select(1);
  const invalid=state.checked;
  room.accept('Wait, no release');
  await room.post(invalid);
  assert.equal(writes,0);
  await room.select(2);
  const valid=state.checked;
  await Promise.all([room.post(valid),room.post(valid)]);
  assert.equal(writes,1);
  room.reset();
  assert.equal(state.turns.length,0);
  assert.equal(state.receipt,null);
});

test('Forge project selection is scoped to the module and the current project',async()=>{
  const {meetingChoices,meetingIssue}=await import('../src/relayService.js');
  const context={moduleKey:'relay-project',extension:{project:{key:'APP'}}};
  const client={searchOpenIssues:async(project,limit)=>{
    assert.equal(project,'APP');assert.equal(limit,50);
    return [{key:'APP-7',fields:{summary:'Check rollout'},comments:[{body:'not for the selector'}]},{key:'APP2-4'}];
  }};
  assert.deepEqual((await meetingChoices(client,context)).issues,[{key:'APP-7',summary:'Check rollout'}]);
  assert.equal(meetingIssue(context,{issueKey:'APP-7'}),'APP-7');
  assert.equal(meetingIssue(context,{issueKey:'APP2-7'}),null);
  assert.equal(meetingIssue({...context,moduleKey:'other'},{issueKey:'APP-7'}),null);
  assert.equal(meetingIssue({extension:{issue:{key:'APP-8'}}},{issueKey:'APP-7'}),'APP-8');
});

test('stopping on unfinalized speech removes the preview and cancels a delayed review',async()=>{
  let state;
  const pending=Promise.withResolvers(),calls=[];
  const room=makeRoom((name,args)=>{calls.push(name);return pending.promise;},s=>state=s,()=>{});
  room.accept('Android 25%');
  const task=room.select(1);
  room.unfinished();
  pending.resolve({ok:true,review:{plan:'Android 25%'},revision:'r'});
  await task;
  assert.equal(state.checked,null);
  assert.equal(state.checking,false);
  await room.select(1);
  const checked=state.checked;
  assert.ok(checked);
  room.unfinished();
  await room.post(checked);
  assert.deepEqual(calls,['reviewRelay','reviewRelay']);
  assert.match(state.notice,/mid-turn/);
});

test('only confirmed playback can finish or be interrupted',()=>{
  const phases=[],queued=[];
  const v=localVoice({SpeechSynthesisUtterance:class{},speechSynthesis:{
    getVoices:()=>[{lang:'en-US',localService:true}],speak:u=>queued.push(u),cancel(){}}},
    {onPlayback:p=>phases.push(p)});
  for(let i=0;i<4;i++){
    v.read('Reply','en-US');
    if(i>=2)queued[i].onstart();
    if(i%2===0)v.stopAudio();
    queued[i].onend();
  }
  assert.deepEqual(phases,['withdrawn','failed','speaking','cancelled','speaking','finished']);
});

test('a short overlapping acknowledgment cannot swallow stop',()=>{
  let state;
  const room=makeRoom(()=>{},s=>state=s,()=>{});
  for(const text of ['Yes, stop.','Yeah. Stop.','Yeah, stop','Stop, yes.','嗯，停一下。','好的，别念了。','好。暂停。','停一下，嗯。']){
    room.accept(text);
    assert.equal(state.turns[0].kind,'control');
  }
  room.accept('好的，暂停发布。');
  assert.notEqual(state.turns[0].kind,'control');
  room.accept('Tom, yes.');
  assert.notEqual(state.turns[0].kind,'control');
  room.accept('Yes, stop the rollout.');
  assert.notEqual(state.turns[0].kind,'control');
});

test('missing native playback falls back once and late events cannot restart it',()=>{
  const phases=[],clips=[],queue=[];
  const v=localVoice({SpeechSynthesisUtterance:class{},speechSynthesis:{
    getVoices:()=>[{lang:'en-US',localService:true}],speak:u=>queue.push(u),cancel(){}},
    Audio:class{constructor(url){this.url=url;clips.push(this);}async play(){}pause(){this.paused=true;}}},
    {onPlayback:p=>phases.push(p)});
  v.read('private','en-US','app');
  queue[0].onend();
  queue[0].onerror();
  assert.equal(clips[0].url,'./audio/app.mp3');
  clips[0].onplaying();
  assert.equal(v.stopAudio(),true);
  clips[0].onended();
  queue[0].onend();
  assert.equal(clips.length,1);
  assert.equal(clips[0].paused,true);
  assert.deepEqual(phases,['summary','cancelled']);
});

test('slow Jira reads offer recovery without duplicate calls or stale prompts',async t=>{
  const {waitForJira}=await import('../src/live/app.js');
  t.mock.timers.enable({apis:['setTimeout']});
  const controls={retry:{hidden:true},startupHelp:{textContent:''}};
  const ui=id=>controls[id];
  let resolve,calls=0;
  const read=waitForJira(()=>{calls++;return new Promise(done=>{resolve=done;});},ui);
  t.mock.timers.tick(7999);
  assert.equal(controls.retry.hidden,true);
  t.mock.timers.tick(1);
  assert.equal(controls.retry.hidden,false);
  assert.match(controls.startupHelp.textContent,/More actions/);
  assert.equal(calls,1);
  resolve('ready');
  assert.equal(await read,'ready');
  assert.equal(controls.retry.hidden,true);
  await assert.rejects(waitForJira(async()=>{throw Error('offline');},ui),/offline/);
  controls.startupHelp.textContent='Retry';
  t.mock.timers.tick(9000);
  assert.equal(controls.startupHelp.textContent,'Retry');
});

test('a stalled read releases the room, a late result stays retired and writes stay locked',async t=>{
  const {meetingRequest}=await import('../src/live/app.js');
  t.mock.timers.enable({apis:['setTimeout']});
  let state,first;
  const client=()=>new Promise(resolve=>{first=resolve;});
  const room=makeRoom((name,data)=>meetingRequest(client,name,data),s=>state=s,()=>{});
  const request=room.refresh();
  t.mock.timers.tick(15000);
  await request;
  assert.equal(state.refreshing,false);
  assert.match(state.sourceError,/Refresh/);
  first({ok:true,sourceId:'expired',evidence:{owner:'stale'}});
  await Promise.resolve();
  assert.equal(state.evidence,null);
  for(const name of ['postRelay','acceptHandoff']){
    const pending=new Promise(()=>{});
    assert.equal(meetingRequest(()=>pending,name,{}),pending);
  }
});

test('empty or failed Jira search still accepts scoped keys and keeps cancellation read-only',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  for(const result of [null,{ok:false},{ok:true,issues:[]}]){
    const elements={},$=id=>elements[id]??={textContent:''};
    const selected=[];
    let close;
    projectPicker($,'OPS',result,key=>selected.push(key),async cb=>{close=cb;});
    assert.equal($('recent').hidden,true);
    assert.equal($('chooser').hidden,false);
    await $('createIssue').onclick();
    close({payload:[]});
    assert.equal($('lookupHelp').textContent,'');
    $('directKey').focus=()=>{};
    close({payload:[{issueId:'10101'}]});
    assert.match($('lookupHelp').textContent,/new key/);
    const submit=value=>{
      $('directKey').value=value;
      $('lookup').onsubmit({preventDefault(){}});
    };
    for(const bad of ['OPS2-1','OPS-0','OPS-3-4','OPS-1?x','<img>'])submit(bad);
    $('issues').options=[{value:'OPS-98'}];
    $('issues').disabled=true;
    submit('OPS-98');
    assert.deepEqual(selected,[]);
    $('issues').disabled=false;
    submit(' ops-98 ');
    assert.deepEqual(selected,['OPS-98']);
    assert.equal($('lookupHelp').textContent,'');
  }
});

test('an empty, out-of-project or locked dropdown cannot clear a meeting',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  const elements={},$=id=>elements[id]??={};
  const selected=[];
  projectPicker($,'OPS',{ok:true,issues:[]},key=>selected.push(key));
  const menu=$('issues');
  menu.options=[{value:''},{value:'OPS-4'},{value:'OPS-5'}];
  $('directKey').value='OPS-4';
  $('lookup').onsubmit({preventDefault(){}});
  $('directKey').value='OPS-9';
  for(const value of ['','OPS2-4','OPS-0','OPS-4']){
    menu.value=value;
    menu.onchange();
    assert.equal(menu.value,'OPS-4');
    assert.equal($('directKey').value,'OPS-9');
    assert.deepEqual(selected,['OPS-4']);
  }
  menu.disabled=true;
  menu.value='OPS-5';
  menu.onchange();
  assert.equal(menu.value,'OPS-4');
  menu.disabled=false;
  menu.value='OPS-5';
  menu.onchange();
  assert.deepEqual(selected,['OPS-4','OPS-5']);
  assert.equal($('directKey').value,'');
});

test('project picker keeps direct lookup when Jira cannot open its creation dialog',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  const elements={},$=id=>elements[id]??={};
  projectPicker($,'OPS',null,()=>assert.fail(),async()=>{throw Error();});
  await $('createIssue').onclick();
  assert.match($('lookupHelp').textContent,/toolbar/);
  assert.equal($('chooser').hidden,false);
});

test('adding a turn prevents navigation and never replaces the project lookup submit handler',async()=>{
  const {bindTurn,projectPicker}=await import('../src/live/app.js');
  for(const project of [true,false]){
    const elements={},$=id=>elements[id]??={textContent:''};
    const selected=[],turns=[];
    $('draft').form={};
    bindTurn($('draft'),{accept:value=>turns.push(value)});
    if(project){
      projectPicker($,'OPS',{ok:true,issues:[]},key=>selected.push(key));
      $('directKey').value='OPS-23';
      $('issues').options=[{value:'OPS-23'}];
      $('lookup').onsubmit({preventDefault(){}});
      assert.deepEqual(selected,['OPS-23']);
    }
    const lines=['Release at 25%.','Wait, Android only at 5%.'];
    let prevented=0;
    for(const line of lines){
      $('draft').value=line;
      $('draft').form.onsubmit({preventDefault(){prevented++;}});
      assert.equal($('draft').value,'');
    }
    assert.equal(prevented,2);
    assert.deepEqual(turns,lines);
    assert.deepEqual(selected,project?['OPS-23']:[]);
  }
});

test('created item lookup checks the viewer, project and exact Jira ID before returning only the key',async()=>{
  const {createdIssueKey}=await import('../src/relayService.js');
  const context={moduleKey:'relay-project',extension:{project:{key:'OPS'}}};
  const requests=[];
  let issue={id:'10101',key:'OPS-8',fields:{summary:'private'}};
  const client={getIssueRaw:async id=>{requests.push(id);return issue;}};
  const lookup=(id,ctx=context)=>createdIssueKey(client,ctx,{issueId:id});
  for(const bad of [null,10101,'','0','10101/other','OPS-8','-9','1?expand','1'.repeat(20)])
    assert.deepEqual(await lookup(bad),{ok:false});
  assert.deepEqual(await lookup('10101',{...context,moduleKey:'other'}),{ok:false});
  assert.deepEqual(await lookup('10101',{...context,extension:{...context.extension,issue:{key:'OPS-9'}}}),{ok:false});
  assert.deepEqual(requests,[]);
  assert.deepEqual(await lookup('10101'),{ok:true,key:'OPS-8'});
  assert.deepEqual(requests,['10101']);
  for(const other of [{id:'10101',key:'OPS2-9'},{id:'10102',key:'OPS-8'},null]){
    issue=other;
    assert.deepEqual(await lookup('10101'),{ok:false});
  }
});

test('native creation fills only a single verified key, leaving Open to the user',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  const elements={},$=id=>elements[id]??={textContent:'',value:'',focus(){}};
  let close,reads=0;
  const selected=[];
  projectPicker($,'OPS',{ok:true,issues:[]},key=>selected.push(key),async cb=>{close=cb;},
    async id=>{reads++;assert.equal(id,'10101');return {ok:true,key:'OPS-8'};});
  for(const payload of [[],[{issueId:'1'},{issueId:'2'}],[{}]]){
    await $('createIssue').onclick();
    await close({payload});
    assert.equal($('directKey').value,'');
  }
  assert.equal(reads,0);
  await $('createIssue').onclick();
  await close({payload:[{issueId:'10101'}]});
  assert.equal(reads,1);
  assert.equal($('directKey').value,'OPS-8');
  assert.match($('lookupHelp').textContent,/Select Open/);
  assert.deepEqual(selected,[]);
  $('issues').options=[{value:'OPS-8'}];
  $('lookup').onsubmit({preventDefault(){}});
  assert.deepEqual(selected,['OPS-8']);
});

test('a late created key cannot replace typed text, a selected issue or a newer request',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  for(const action of ['edit','select','reopen','denied','foreign']){
    const elements={},$=id=>elements[id]??={value:'',textContent:'',focus(){}};
    let close;
    const pending=Promise.withResolvers();
    projectPicker($,'OPS',null,()=>{},async cb=>{close=cb;},()=>pending.promise);
    await $('createIssue').onclick();
    const reading=close({payload:[{issueId:'10101'}]});
    if(action==='edit'){$('directKey').value='OPS-77';$('directKey').oninput();}
    if(action==='select'){$('issues').value='OPS-88';$('issues').onchange();}
    if(action==='reopen')await $('createIssue').onclick();
    if(action==='denied')pending.reject(Error('denied'));
    else pending.resolve({ok:true,key:action==='foreign'?'OTHER-1':'OPS-8'});
    await reading;
    assert.equal($('directKey').value,action==='edit'?'OPS-77':'');
    if(['denied','foreign'].includes(action))assert.match($('lookupHelp').textContent,/new key/);
    else assert.equal($('lookupHelp').textContent,'');
  }
});

test('evidence opens only same-site work items and numeric source comments',async()=>{
  const {evidencePath}=await import('../src/live/app.js');
  assert.equal(evidencePath('OPS_2-8'),'/browse/OPS_2-8');
  assert.equal(evidencePath('OPS-18','4096'),'/browse/OPS-18?focusedCommentId=4096');
  for(const key of ['','OPS-0',' OPS-1','//other.example','OPS-2?redirect=x','OPS-3/../4','OPS-1\n',null]){
    assert.equal(evidencePath(key),null);
  }
  for(const id of ['','0','../8','9&x=y','9#fragment',null,{}]){
    assert.equal(evidencePath('OPS-1',id),null);
  }
});

test('direct lookup keeps an empty project usable until Jira verifies the exact work item',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  for(const response of [null,{ok:false},{ok:true,evidence:{key:'OPS-5'}},{ok:true,evidence:{key:'OPS-4'}},'throw']){
    const elements={},$=id=>elements[id]??={};
    const chosen=[];
    $('issues').options=[{value:'OPS-4'}];
    projectPicker($,'OPS',{ok:true,issues:[]},key=>chosen.push(key),async()=>{},null,async key=>{
      assert.equal(key,'OPS-4');
      if(response==='throw')throw Error('offline');
      return response;
    });
    $('directKey').value='ops-4';
    await $('lookup').onsubmit({preventDefault(){}});
    if(response?.evidence?.key==='OPS-4'){
      assert.deepEqual(chosen,['OPS-4']);
      assert.equal($('recent').hidden,false);
    }else{
      assert.deepEqual(chosen,[]);
      assert.equal($('directKey').value,'ops-4');
      assert.equal($('recent').hidden,true);
      assert.equal($('createIssue').hidden,false);
      assert.match($('lookupHelp').textContent,/verify/);
    }
  }
});

test('a delayed direct lookup cannot replace a newer entry, menu choice or locked meeting',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  for(const action of ['edit','menu','locked']){
    const elements={},$=id=>elements[id]??={};
    const chosen=[],pending=Promise.withResolvers();
    $('issues').options=[{value:'OPS-4'},{value:'OPS-5'}];
    projectPicker($,'OPS',null,key=>chosen.push(key),null,null,()=>pending.promise);
    $('directKey').value='OPS-4';
    const request=$('lookup').onsubmit({preventDefault(){}});
    if(action==='edit'){
      $('directKey').value='OPS-5';
      $('directKey').oninput();
    }else if(action==='menu'){
      $('issues').value='OPS-5';
      $('issues').onchange();
    }else $('issues').disabled=true;
    pending.resolve({ok:true,evidence:{key:'OPS-4'}});
    await request;
    assert.deepEqual(chosen,action==='menu'?['OPS-5']:[]);
    assert.doesNotMatch($('lookupHelp').textContent,/Checking/);
  }
});

test('a stalled project list never locks direct access or resets a verified choice',async()=>{
  const {projectPicker}=await import('../src/live/app.js');
  const old=globalThis.document;
  globalThis.document={createElement:()=>({})};
  try{
    for(const response of [null,{ok:true,issues:[]},{ok:true,issues:[{key:'OPS-4',summary:'same'},{key:'OPS-5',summary:'another'}]}]){
      const elements={},$=id=>elements[id]??={};
      const menu=$('issues'),pending=Promise.withResolvers(),selected=[];
      menu.options=[{value:''}];
      menu.append=o=>menu.options.push(o);
      projectPicker($,'OPS',pending.promise,k=>selected.push(k),async()=>{},null,async key=>({ok:true,evidence:{key}}));
      assert.match($('startupTitle').textContent,/Loading/);
      assert.equal($('createIssue').hidden,false);
      $('directKey').value='OPS-4';
      await $('lookup').onsubmit({preventDefault(){}});
      $('directKey').value='OPS-6';
      pending.resolve(response);
      await pending.promise;
      assert.equal($('recent').hidden,false);
      assert.equal(menu.value,'OPS-4');
      assert.equal(menu.options.filter(o=>o.value==='OPS-4').length,1);
      assert.equal(menu.options.length,response?.issues?.length?3:2);
      assert.equal($('directKey').value,'OPS-6');
      assert.deepEqual(selected,['OPS-4']);
    }
  }finally{globalThis.document=old;}
});

test('first visit can revise locally, open a real key and never post the example',async t=>{
  const {mount}=await import('../src/live/app.js');
  const el=()=>({value:'',textContent:'',form:{},children:[],focus(){},append(child){this.children.push(child);},
    replaceChildren(){this.children=[];},get options(){return this.children;}});
  const elements={},byId=id=>elements[id]??=el();
  let cleanup;
  for(const [name,value] of Object.entries({
    document:{getElementById:byId,createElement:el,addEventListener(){}},
    window:{addEventListener(type,fn){if(type==='pagehide')cleanup=fn;}},innerWidth:1024
  })){
    const old=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>{if(old)Object.defineProperty(globalThis,name,old);else delete globalThis[name];});
  }
  const pending=Promise.withResolvers(),calls=[];
  const evidence={key:'OPS-4',pending:[],status:'Open',assignee:'Lee'};
  try{
    await mount({context:async()=>({extension:{project:{key:'OPS'}}}),invoke:async(name,data)=>{
      calls.push([name,data]);
      if(name==='meetingChoices')return pending.promise;
      if(name==='meetingEvidence')return {ok:true,evidence};
      if(name==='reviewRelay')return {ok:true,revision:'1',review:{...evidence,plan:data.plan,lines:[data.plan]}};
      throw Error('unexpected write');
    }});
    assert.equal(byId('trial').hidden,false);
    byId('trialAction').onclick();
    byId('trialAction').onclick();
    assert.equal(byId('phase').textContent,'Local preview');
    assert.equal(byId('source').hidden,true);
    assert.equal(byId('entry').hidden,true);
    assert.deepEqual(calls,[['meetingChoices',{}]]);
    pending.resolve({ok:true,issues:[]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(byId('retry').hidden,true);
    assert.equal(byId('recent').hidden,true);
    byId('directKey').value='OPS-4';
    await byId('lookup').onsubmit({preventDefault(){}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(calls.map(c=>c[0]),['meetingChoices','meetingEvidence','reviewRelay']);
    assert.equal(calls[2][1].issueKey,'OPS-4');
    assert.match(calls[2][1].plan,/Android only at 5%/);
    assert.equal(byId('phase').textContent,'Review');
    assert.equal(byId('source').hidden,false);
    assert.match(byId('review').children.at(-1).textContent,/No comment will be posted/);
  }finally{pending.resolve(null);cleanup?.();}
});

test('a missed correction at capacity retires the proposal and preserves the typed wording',async()=>{
  const {bindTurn}=await import('../src/live/app.js');
  const calls=[];
  let state;
  const room=makeRoom(async name=>{
    calls.push(name);
    return {ok:true,review:{lines:[]},revision:'r1'};
  },s=>state=s,()=>{});
  for(let i=0;i<199;i++)room.accept('Yes.');
  room.accept('Both platforms at 25%.');
  await room.select(200);
  const checked=state.checked;
  assert.ok(checked);
  const draft={form:{},value:'Wait, hold both platforms.'};
  bindTurn(draft,room);
  draft.form.onsubmit({preventDefault(){}});
  await room.select(200);
  await room.post(checked);
  assert.deepEqual(calls,['reviewRelay']);
  assert.equal(draft.value,'Wait, hold both platforms.');
  assert.equal(state.checked,null);
  assert.equal(state.turns.length,200);
  room.reset();
  room.accept(draft.value);
  await room.select(1);
  assert.ok(state.checked);
});

test('a full room cannot accept or reread an older handoff after losing a turn',async()=>{
  for(const pending of [false,true]){
    const calls=[],write=Promise.withResolvers();
    let state;
    const h={ok:true,version:'v1',plan:'Ship',commentId:'1',sourceId:'a',canAccept:true};
    const room=makeRoom(async name=>{
      calls.push(name);
      return name==='readHandoff'?h:write.promise;
    },s=>state=s,()=>{});
    for(let i=0;i<200;i++)room.accept('Yes.');
    await room.checkHandoff();
    assert.ok(state.handoff);
    const saved=state.handoff;
    const waiting=pending?room.checkHandoff(saved):null;
    room.accept('Wait, hold both platforms.');
    if(pending){
      assert.equal(state.posting,true);
      write.resolve({...h,acceptedAt:123});
      await waiting;
      assert.match(state.notice,/earlier proposal/);
    }
    assert.equal(state.handoff,null);
    await room.checkHandoff(saved);
    await room.checkHandoff();
    assert.deepEqual(calls,pending?['readHandoff','acceptHandoff']:['readHandoff']);
  }
});
