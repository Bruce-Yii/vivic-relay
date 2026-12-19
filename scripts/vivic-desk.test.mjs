import test from 'node:test';
import assert from 'node:assert/strict';
import {deskWindow,setup,deskOnsetMs,deskMetrics,deskTimings,checkResume,stopPlayback,playbackMismatch} from './desk-fixture.mjs';
import {setImmediate as flush} from 'node:timers/promises';

test('an unreported restart cannot hide behind a cancellation packet',()=>{
  const log=['source-start','audio-playing','source-stop','audio-paused','audio-cancelled'];
  const check=(...types)=>playbackMismatch(types.map(type=>({type})));
  assert.equal(check(...log),null);
  assert.equal(check(...log,'source-start'),'unreported source-start');
  assert.equal(check(...log,'source-start','clip','audio-playing'),'unreported source-start');
  assert.equal(check('source-start','audio-playing','audio-cancelled'),'missing source stop');
  assert.equal(check(...log,'audio-resumed'),'missing source start');
  assert.equal(check(...log,'source-start','audio-playing','source-stop','audio-cancelled'),null);
});

test('decoder drain cannot extend the last trial or hide a late action',()=>{
  const log=[
    {ms:6999,inputMs:7000,type:'clip'},
    {ms:7000,inputMs:7020,type:'blockers'},
    {ms:13999,inputMs:14000,type:'audio-paused'},
    {ms:13999.5,inputMs:Infinity,type:'stop'},
    {ms:14000,inputMs:Infinity,type:'audio-cancelled'}
  ];
  assert.deepEqual(deskWindow(log,0,7000).events,[log[0]]);
  const last=deskWindow(log,1,7000,true);
  assert.deepEqual(last.events,log.slice(1,3));
  assert.deepEqual(last.late,['stop','audio-cancelled']);
});

test('virtual desk rejects slow cancellations even if all controls are correct',()=>{
  const rows=Array.from({length:40},(_,i)=>({i,expected:i<20?'stop':'ack',cancelMs:500,reasons:[]}));
  rows[18].cancelMs=900;
  rows[19].cancelMs=1200;
  assert.deepEqual(deskMetrics(rows,20),{pairs:20,cancelled:20,acknowledgments:20,
    medianMs:500,p95Ms:900,pass:true});
  rows[18].cancelMs=900.01;
  assert.equal(deskMetrics(rows,20).pass,false);
  rows[18].cancelMs=800;
  rows[10].cancelMs=501;
  for(let i=11;i<18;i++)rows[i].cancelMs=501;
  assert.equal(deskMetrics(rows,20).medianMs,500.5);
  assert.equal(deskMetrics(rows,20).pass,false);
});

test('a miss or an interrupted acknowledgment fails even with fast hits',()=>{
  const rows=[100,200,null,null].map((cancelMs,i)=>({i,expected:i<2?'stop':'ack',cancelMs,reasons:[]}));
  assert.equal(deskMetrics(rows,2).pass,true);
  rows[2].reasons=['false interruption'];
  assert.equal(deskMetrics(rows,2).pass,false);
  rows[2].reasons=[];
  rows[1].reasons=['playback not discarded'];
  assert.deepEqual(deskMetrics(rows,2),{pairs:2,cancelled:1,acknowledgments:2,medianMs:100,p95Ms:100,pass:false});
  rows[0].cancelMs=null;
  assert.equal(deskMetrics(rows,2).p95Ms,null);
  assert.throws(()=>deskMetrics(rows.slice(1),2),/Incomplete/);
  assert.throws(()=>deskMetrics(rows.reverse(),2),/unordered/);
});

test('late residual audio matches its clip but a second speaker wins',()=>{
  const {match}=setup();
  const ref=Float32Array.from({length:24000},(_,i)=>Math.sin(i*.036+i*i*.000001)+.3*Math.sin(i*.17));
  const end=14000;
  const frame=Int16Array.from(ref.slice(end-8962,end-8962+320),x=>x*2200);
  assert.ok(match(frame,ref,end));
  const mixed=Int16Array.from(frame,(x,i)=>x+3600*Math.sin(i*.23));
  assert.equal(match(mixed,ref,end),false);
});

test('fractional path refinement still rejects an independent foreground voice',()=>{
  const {match}=setup();
  let seed=492;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1;
  const ref=Float32Array.from({length:18000},noise);
  const end=15000;
  const paths=[2100,3390,4800];
  const echo=Int16Array.from({length:320},(_,i)=>paths.reduce((sum,d)=>
    sum+4000*(.4*ref[end-d+i-3]+.6*ref[end-d+i-2]),0));
  assert.equal(match(echo,ref,end,paths,true),true);
  const foreground=Int16Array.from(echo,x=>x+4500*noise());
  assert.equal(match(foreground,ref,end,paths,true),false);
  assert.equal(match(echo,ref,end,paths.map(d=>d+100),true),false);
});

test('a reflection plus the direct signal is echo, but an independent voice still interrupts',()=>{
  const {match}=setup();
  let seed=749;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1;
  const ref=Float32Array.from({length:20000},noise);
  for(const lag of [53,191,407,735]){
    const echo=Int16Array.from({length:320},(_,j)=>6500*(ref[8013+j]+.71*ref[8013+j-lag]));
    assert.equal(match(echo,ref,12100),true);
    const speech=Int16Array.from(echo,x=>x+6400*noise());
    assert.equal(match(speech,ref,12100),false);
  }
});

test('two-path playback stays audible and a competing voice pauses it within five frames',async()=>{
  let seed=75;
  const noise=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1;
  const reference=Float32Array.from({length:32000},noise);
  const f=setup({reference});
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  f.advance(.18);
  for(let n=0;n<25;n++){
    const sample=320*n+703;
    f.advance(.02);
    f.frame(Int16Array.from({length:320},(_,j)=>6500*(reference[sample+j]+.71*reference[sample+j-173])+(n<20?0:6600*noise())));
    if(n<20)assert.deepEqual(f.actions,['start']);
  }
  assert.deepEqual(f.actions,['start','stop']);
  assert.equal(f.packets.filter(p=>typeof p!=='string').length,25);
});

test('one sharp transient is ignored but sustained frication pauses a reply',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  const burst=()=>Int16Array.from({length:320},(_,i)=>i%2?1800:-1800);
  f.frame(burst());
  f.frame(new Int16Array(320));
  f.frame(burst());
  assert.deepEqual(f.actions,['start']);
  f.frame(burst());
  assert.deepEqual(f.actions,['start','stop']);
});

test('desk pauses before ASR, resumes an ack, and never restarts a cancelled answer',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  for(let i=0;i<4;i++)f.frame();
  assert.deepEqual(f.actions,['start']);
  f.frame();
  assert.deepEqual(f.actions,['start','stop']);
  f.receive({resume:true,throughMs:100});
  f.receive({cancel:true});
  f.receive({resume:true,throughMs:100});
  assert.deepEqual(f.actions,['start','stop','start','stop']);
});

test('speech after a partial cancellation does not hold the next answer',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  f.receive({cancel:true});
  for(let i=0;i<10;i++)f.frame();
  f.receive({turnEnded:true,throughMs:200});
  f.receive({clip:'blocked'});
  await flush();
  assert.deepEqual(f.actions,['start','stop','start']);
  assert.equal(f.packets.filter(p=>typeof p==='string'&&p.startsWith('audio cancelled')).length,1);
  for(let i=0;i<5;i++)f.frame();
  assert.deepEqual(f.actions,['start','stop','start','stop']);
});

test('a provisional Yes needs quiet and cannot undo Pause or Stop',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  const quiet=()=>{for(let i=0;i<6;i++)f.frame(new Int16Array(320));};
  for(let i=0;i<5;i++)f.frame();
  f.receive({softResume:true,throughMs:100});
  assert.deepEqual(f.actions,['start','stop']);
  quiet();
  f.receive({softResume:true,throughMs:100});
  f.receive({softResume:true,throughMs:100});
  assert.deepEqual(f.actions,['start','stop','start']);
  f.receive({paused:true});
  for(let i=0;i<5;i++)f.frame();
  quiet();
  f.receive({softResume:true,throughMs:100});
  f.receive({cancel:true});
  f.receive({softResume:true,throughMs:100});
  assert.deepEqual(f.actions,['start','stop','start','stop']);
});

test('low level reflections cannot pause a reply, foreground voice can',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  for(let i=0;i<40;i++)f.frame(Int16Array.from({length:320},(_,j)=>1800*Math.sin(.2*j)));
  assert.deepEqual(f.actions,['start']);
  for(let i=0;i<5;i++)f.frame();
  assert.deepEqual(f.actions,['start','stop']);
});

test('consent gates microphone, mute replaces every frame and Jira loss stops the track',async()=>{
  const f=setup();
  await f.ui('start').onclick();
  assert.equal(f.constraints.length,0);
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  assert.equal(f.constraints[0].audio.echoCancellation.exact,true);
  f.frame();
  f.ui('mute').onclick();
  assert.equal(f.track.enabled,false);
  f.frame();
  assert.equal(new Int16Array(f.packets[0])[0],12345);
  assert.ok(new Int16Array(f.packets[1]).every(x=>x===0));
  f.receive({ended:'Disconnected'});
  assert.equal(f.stops,1);
  f.frame();
  assert.equal(f.packets.length,3);
  assert.equal(f.packets.at(-1),'end');
});
test('a microphone lacking confirmed AEC is immediately released',async()=>{
  const f=setup({aec:false});
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  assert.equal(f.stops,1);
  assert.match(f.ui('hint').textContent,/echo cancellation/);
});
test('revoking consent while the permission dialog is pending closes a late stream',async()=>{
  const d=Promise.withResolvers(),f=setup({pending:d.promise});
  f.ui('consent').checked=true;
  const run=f.ui('start').onclick();
  await flush();
  assert.equal(f.constraints.length,1);
  f.ui('consent').checked=false;
  f.ui('consent').onchange();
  d.resolve();
  await run;
  assert.equal(f.stops,1);
  assert.deepEqual(f.packets,['end']);
});

test('explicit pause survives a delayed Jira clip and acknowledgments until explicit resume',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({paused:true});
  f.receive({clip:'app'});
  await flush();
  f.receive({resume:true});
  assert.deepEqual(f.actions,[]);
  f.receive({paused:false});
  f.advance(.4);
  f.receive({paused:true});
  f.receive({resume:true});
  assert.deepEqual(f.actions,['start','stop']);
  f.receive({paused:false});
  assert.match(f.ui('playback').textContent,/resumed/);
  f.receive({paused:true});
  f.advance(10);
  f.receive({paused:false});
  assert.deepEqual(f.actions,['start','stop','start','stop']);
  assert.match(f.ui('playback').textContent,/cancelled/);
});

test('changing the question discards a paused answer',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  f.receive({paused:true});
  f.receive({cancel:true});
  f.receive({paused:false});
  assert.deepEqual(f.actions,['start','stop']);
  f.receive({clip:'person'});
  await flush();
  assert.deepEqual(f.actions,['start','stop','start']);
});

test('Stop reply discards just the current summary and leaves the microphone available',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  assert.equal(f.ui('stopReply').disabled,false);
  f.ui('stopReply').onclick();
  f.receive({resume:true,softResume:true});
  await flush();
  assert.deepEqual(f.actions,['start','stop']);
  assert.equal(f.ui('stopReply').disabled,true);
  assert.equal(f.stops,0);
  assert.equal(f.track.enabled,true);
  f.receive({clip:'person'});
  await flush();
  assert.deepEqual(f.actions,['start','stop','start']);
  assert.equal(f.packets.filter(x=>String(x).startsWith('audio cancelled')).length,1);
});

test('Escape drops a pending decode or held suffix and ignores key repeats',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  let count=0;
  const esc={key:'Escape',preventDefault(){count++;}};
  f.key(esc);
  f.receive({clip:'app'});
  f.key(esc);
  await flush();
  assert.deepEqual(f.actions,[]);
  f.receive({clip:'app'});
  await flush();
  f.key({...esc,repeat:true});
  f.key({...esc,isComposing:true});
  f.key({...esc,key:'Enter'});
  assert.deepEqual(f.actions,['start']);
  f.receive({paused:true});
  f.key(esc);
  f.receive({paused:false,resume:true});
  await flush();
  assert.deepEqual(f.actions,['start','stop']);
  assert.equal(count,2);
  assert.equal(f.ui('stopReply').disabled,true);
});

test('desk timing follows the inserted Yes, even with a partial-frame lead',()=>{
  const pcm=Buffer.alloc(96000);
  assert.throws(()=>deskOnsetMs(pcm,true),/must contain speech/);
  for(const offset of [400,350,300,250,200,150]){
    pcm.writeInt16LE(-2300,offset*32);
    assert.equal(deskOnsetMs(pcm,true),offset);
    assert.equal(deskOnsetMs(pcm,false),400);
  }
});

test('a late Yes or echo cannot reopen playback over a new speaker',async()=>{
  for(const signal of [{resume:true},{softResume:true},{paused:false}]){
    const f=setup();
    f.ui('consent').checked=true;
    await f.ui('start').onclick();
    f.receive({clip:'app'});
    await flush();
    const speak=()=>{for(let i=0;i<6;i++)f.frame();};
    const quiet=()=>{for(let i=0;i<7;i++)f.frame(new Int16Array(320));};
    speak();
    quiet();
    speak();
    f.receive({...signal,throughMs:120});
    assert.deepEqual(f.actions,['start','stop']);
    quiet();
    f.receive({...signal,throughMs:120});
    assert.deepEqual(f.actions,['start','stop']);
    f.receive({...signal,throughMs:380});
    assert.deepEqual(f.actions,['start','stop','start']);
  }
});

test('a delayed question final cannot open a fresh answer over the next speaker',async()=>{
  for(const final of [{turnEnded:true},{cancel:true}]){
    const f=setup();
    f.ui('consent').checked=true;
    await f.ui('start').onclick();
    for(let i=0;i<6;i++)f.frame();
    for(let i=0;i<7;i++)f.frame(new Int16Array(320));
    for(let i=0;i<6;i++)f.frame();
    f.receive({...final,throughMs:120});
    f.receive({clip:'blocked'});
    await flush();
    assert.deepEqual(f.actions,[]);
    f.receive({resume:true,throughMs:380});
    assert.deepEqual(f.actions,['start']);
  }
});

test('only a final may cover a single weak frame at a settled speech boundary',async()=>{
  for(const [tail,gap,signal,release] of [
    [[700],6,{resume:true},true],
    [[700],5,{resume:true},false],
    [[700,700],7,{resume:true},false],
    [[4000],7,{resume:true},false],
    [[700],7,{softResume:true},false],
    [[700],7,{paused:false},false]
  ]){
    const f=setup();
    f.ui('consent').checked=true;
    await f.ui('start').onclick();
    f.receive({clip:'app'});
    await flush();
    for(let i=0;i<6;i++)f.frame();
    for(const level of tail)f.frame(new Int16Array(320).fill(level));
    for(let i=0;i<gap;i++)f.frame(new Int16Array(320));
    f.receive({...signal,throughMs:120});
    assert.deepEqual(f.actions,release?['start','stop','start']:['start','stop']);
  }
});

test('a settled return to the pre-speech noise floor does not mask a final Yes',async()=>{
  for(const variant of ['matched','different','rising','new speaker','no history','partial','active']){
    const f=setup();
    f.ui('consent').checked=true;
    await f.ui('start').onclick();
    f.receive({clip:'app'});
    await flush();
    const hum=(freq=.20,amplitude=900)=>Int16Array.from({length:320},(_,j)=>amplitude*Math.sin(j*freq));
    const silence=()=>new Int16Array(320);
    for(let i=0;i<8;i++)f.frame(variant==='no history'?silence():hum());
    for(let i=0;i<8;i++)f.frame();
    for(let i=0;i<12;i++){
      const tail=variant==='different'?hum(.9):variant==='rising'?hum(.2,2200):hum();
      f.frame(variant==='new speaker' && i>=9?new Int16Array(320).fill(5000):tail);
    }
    if(variant!=='active')for(let i=0;i<7;i++)f.frame(silence());
    f.receive({[variant==='partial'?'softResume':'resume']:true,throughMs:480});
    assert.deepEqual(f.actions,variant==='matched'?['start','stop','start']:['start','stop'],variant);
  }
});

test('only a resume attributed to this turn counts, even if a late request is ignored',()=>{
  const request={type:'final-resume-request',throughMs:4000,inputMs:7200};
  const resumed={type:'audio-resumed',throughMs:12000,inputMs:12700};
  const check=events=>checkResume(events,11400,14000);
  assert.equal(check([request]),null);
  assert.equal(check([{type:'audio-paused'},request]),'unresolved hold');
  assert.equal(check([request,resumed]),null);
  assert.equal(check([resumed,resumed]),'duplicate resume');
  for(const throughMs of [undefined,NaN,4000,11400,12701]){
    assert.equal(check([{...resumed,throughMs}]),'resume outside turn');
  }
  assert.equal(check([{...resumed,inputMs:Infinity}]),'resume outside turn');
  assert.equal(check([{...resumed,inputMs:14020}]),'resume outside turn');
});

test('a missing final explains the expired hold without playing stale speech',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'blocked'});
  await flush();
  f.advance(.3);
  for(let i=0;i<5;i++)f.frame();
  assert.match(f.ui('playback').textContent,/Resume.*Stop/);
  for(let i=0;i<170;i++)f.frame(new Int16Array(320));
  assert.match(f.ui('playback').textContent,/Ask again/);
  f.receive({resume:true,throughMs:3500});
  assert.deepEqual(f.actions,['start','stop']);
  assert.equal(f.ui('stopReply').disabled,true);
});

test('an explicit pause updates a speculative hold and expires even on mute',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'blocked'});
  await flush();
  f.advance(.3);
  for(let i=0;i<5;i++)f.frame();
  f.receive({paused:true,throughMs:100});
  assert.match(f.ui('playback').textContent,/Resume/);
  f.ui('mute').onclick();
  assert.match(f.ui('playback').textContent,/muted/);
  assert.equal(f.ui('mute').textContent,'Unmute');
  f.advance(10);
  f.frame();
  assert.match(f.ui('playback').textContent,/Ask again/);
  assert.equal(f.ui('stopReply').disabled,true);
  f.receive({paused:false});
  assert.deepEqual(f.actions,['start','stop']);
});

test('report a false resume even if followed by cancellation and keep holds as misses',()=>{
  const rows=['paused','resumed','playing','cancelled','resumed'].map((phase,i)=>({
    i,expected:i===4?'ack':'stop',audio:phase==='playing'?['audio-playing']:['audio-playing','audio-'+phase],
    reasons:i<3?['missed stop']:[]
  }));
  rows[1].audio.push('audio-cancelled');
  assert.deepEqual(stopPlayback(rows),{trials:4,resumed:[1],held:[0],other:[2]});
  for(const type of ['audio-playing','audio-manual-resume']){
    rows[1].audio=['audio-playing','audio-paused',type,'audio-cancelled'];
    assert.deepEqual(stopPlayback(rows).resumed,[1]);
  }
});

async function quietHold(){
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'blocked'});
  await flush();
  f.advance(.375);
  for(let i=0;i<5;i++)f.frame();
  const button=f.ui('continueReply');
  for(let i=0;i<39;i++)f.frame(new Int16Array(320));
  assert.equal(button.hidden,true);
  f.frame(new Int16Array(320));
  assert.equal(button.disabled,false);
  assert.equal(button.hidden,false);
  return {f,button,act:button.onclick};
}

test('a spoken resume can release an acoustic hold exactly once',async()=>{
  const {f,button}=await quietHold();
  const before=f.packets.length;
  const request={continueHeld:true,fromMs:300,throughMs:800};
  f.receive(request);
  f.receive(request);
  assert.deepEqual(f.offsets,[0,.375]);
  assert.equal(button.hidden,true);
  assert.deepEqual(f.packets.slice(before),['audio resumed 900']);
  for(let i=0;i<5;i++)f.frame();
  for(let i=0;i<40;i++)f.frame(new Int16Array(320));
  f.receive(request);
  assert.deepEqual(f.offsets,[0,.375]);
});

test('spoken recovery rejects an old, invalid, interrupted or cancelled request',async()=>{
  for(const change of [f=>f.frame(),f=>f.receive({paused:true,throughMs:900}),
    f=>f.ui('mute').onclick(),f=>f.ui('stopReply').onclick(),f=>f.receive({cancel:true}),
    f=>f.ui('end').onclick(),f=>f.advance(10),f=>f.receive({clip:'person'})]){
    const {f}=await quietHold();
    for(const [fromMs,throughMs] of [[0,800],[800,800],[300,920],[undefined,800],[300,undefined]]){
      f.receive({continueHeld:true,fromMs,throughMs});
    }
    change(f);
    f.receive({continueHeld:true,fromMs:300,throughMs:800});
    assert.deepEqual(f.offsets,[0]);
  }
});

test('a final from before mute cannot restart a held reply on either side of unmute',async()=>{
  const {f}=await quietHold();
  const late=[{continueHeld:true,fromMs:300,throughMs:800},{resume:true,throughMs:800},
    {softResume:true,throughMs:800}];
  f.ui('mute').onclick();
  for(const m of late)f.receive(m);
  f.ui('mute').onclick();
  for(let i=0;i<40;i++)f.frame(new Int16Array(320));
  for(const m of late)f.receive(m);
  assert.deepEqual(f.offsets,[0]);
  f.receive({continueHeld:true,fromMs:1000,throughMs:1500});
  assert.deepEqual(f.offsets,[0,.375]);
});

test('explicit pause survives a resume crossing mute until a fresh spoken command',async()=>{
  for(const duringMute of [true,false]){
    const {f}=await quietHold();
    f.receive({paused:true,throughMs:900});
    f.ui('mute').onclick();
    const old={paused:false,fromMs:600,throughMs:900};
    if(duringMute)f.receive(old);
    f.frame();
    f.ui('mute').onclick();
    for(let i=0;i<40;i++)f.frame(new Int16Array(320));
    if(!duringMute)f.receive(old);
    f.receive({resume:true,throughMs:1500});
    f.receive({continueHeld:true,fromMs:800,throughMs:1500});
    assert.deepEqual(f.offsets,[0]);
    f.receive({continueHeld:true,fromMs:1000,throughMs:1500});
    assert.deepEqual(f.offsets,[0,.375]);
  }
});

test('manual recovery plays exactly the held suffix once and sends no Jira command',async()=>{
  const {f,button,act}=await quietHold();
  const before=f.packets.length;
  act();act();
  assert.deepEqual(f.offsets,[0,.375]);
  assert.equal(button.hidden,true);
  assert.deepEqual(f.packets.slice(before),['audio manual-resume 900']);
});

test('an old continue action cannot overrule speech, pause, mute, expiry or dismissal',async()=>{
  for(const change of [f=>f.frame(),f=>f.receive({paused:true,throughMs:900}),
    f=>f.ui('mute').onclick(),f=>f.ui('stopReply').onclick(),f=>f.receive({cancel:true}),
    f=>f.ui('end').onclick(),f=>{f.advance(10);f.frame(new Int16Array(320));},
    f=>{for(let i=0;i<130;i++)f.frame(new Int16Array(320));}]){
    const {f,button,act}=await quietHold();
    change(f);act();
    assert.equal(button.hidden,true);
    assert.deepEqual(f.actions,['start','stop']);
  }
});

test('a new speaker invalidates the previous action even when the same reply is held again',async()=>{
  const {f,button,act}=await quietHold();
  for(let i=0;i<5;i++)f.frame();
  for(let i=0;i<40;i++)f.frame(new Int16Array(320));
  act();
  assert.deepEqual(f.actions,['start','stop']);
  button.onclick();
  assert.deepEqual(f.offsets,[0,.375]);
});

test('soft voiced foreground needs five contiguous frames with varying pitch and power',async()=>{
  const pitch=[.12,.17,.20,.25,.21],level=[900,1200,1900,1500,1100];
  const tone=(a,w)=>Int16Array.from({length:320},(_,j)=>a*Math.sin(j*w));
  const voice=level.map((a,i)=>tone(a,pitch[i]));
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  let seed=31;
  for(const frames of [
    level.map(a=>tone(a,.2)),pitch.map(w=>tone(1500,w)),
    pitch.map(w=>tone(210/w,w)),
    level.map(()=>Int16Array.from({length:320},()=>((seed=seed*16807%2147483647)/2147483647-.5)*2400)),
    voice.slice(0,4)
  ]){
    for(const frame of frames)f.frame(frame);
    f.frame(new Int16Array(320));
    assert.deepEqual(f.actions,['start']);
  }
  for(const frame of voice.slice(0,4))f.frame(frame);
  assert.deepEqual(f.actions,['start']);
  f.frame(voice[4]);
  assert.deepEqual(f.actions,['start','stop']);
});

test('virtual timing separates pre-Stop holds and continuous acknowledgments',()=>{
  const rows=[-20,0,.01,500,500.01,null,NaN].map(pauseMs=>({expected:'stop',pauseMs}));
  rows.push({expected:'ack',audio:['audio-playing'],reasons:[]},
    {expected:'ack',audio:['audio-playing','audio-paused','audio-resumed'],reasons:[]},
    {expected:'ack',audio:['audio-resumed'],reasons:['resume outside turn']});
  assert.deepEqual(deskTimings(rows),{beforeStop:2,by500:2,late:1,missing:2,
    ackResumed:1,ackContinuous:1,ackFailed:1});
});

test('stationary hiss does not hold playback or hide the next voiced turn',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'app'});
  await flush();
  let seed=173;
  const hiss=()=>((seed=Math.imul(seed,1664525)+1013904223)>>>0)/2147483648-1;
  for(let n=0;n<10;n++)f.frame(new Int16Array(320));
  for(let n=0;n<50;n++)f.frame(Int16Array.from({length:320},()=>5200*hiss()));
  assert.deepEqual(f.actions,['start']);
  for(let n=0;n<5;n++)f.frame(Int16Array.from({length:320},(_,i)=>5200*hiss()+9000*Math.sin(i*.23)));
  assert.deepEqual(f.actions,['start','stop']);
  assert.equal(f.packets.filter(p=>typeof p!=='string').length,65);
});

test('Shift+Enter resumes only the visible held suffix, once, without a sender command',async()=>{
  const {f,button}=await quietHold();
  const before=f.packets.length;
  let handled=0;
  const key={key:'Enter',shiftKey:true,preventDefault(){handled++;}};
  for(const guard of [{repeat:true},{isComposing:true},{ctrlKey:true},{altKey:true},
      {metaKey:true},{defaultPrevented:true},{shiftKey:false},{target:{isContentEditable:true}}]){
    f.key({...key,...guard});
  }
  assert.equal(handled,0);
  assert.equal(button.hidden,false);
  f.key(key);
  f.key(key);
  assert.equal(handled,1);
  assert.deepEqual(f.offsets,[0,.375]);
  assert.deepEqual(f.packets.slice(before),['audio manual-resume 900']);
  assert.equal(button.hidden,true);
});

test('keyboard recovery cannot override another speaker, explicit pause, mute or expiry',async()=>{
  for(const change of [f=>f.frame(),f=>f.receive({paused:true,throughMs:900}),
      f=>f.ui('mute').onclick(),f=>f.ui('stopReply').onclick(),f=>f.advance(10)]){
    const {f}=await quietHold();
    change(f);
    f.key({key:'Enter',shiftKey:true,preventDefault(){assert.fail('not available');}});
    assert.deepEqual(f.offsets,[0]);
  }
});

test('a late Resume behind newer speech cannot turn explicit Pause into automatic playback',async()=>{
  const {f}=await quietHold();
  f.receive({paused:true,throughMs:900});
  for(let i=0;i<6;i++)f.frame();
  for(let i=0;i<8;i++)f.frame(new Int16Array(320));
  f.receive({paused:false,fromMs:900,throughMs:940});
  f.receive({resume:true,throughMs:1160});
  assert.deepEqual(f.offsets,[0]);
  assert.match(f.ui('playback').textContent,/paused/);
  for(let i=0;i<20;i++)f.frame(new Int16Array(320));
  f.receive({continueHeld:true,fromMs:1180,throughMs:1460});
  assert.deepEqual(f.offsets,[0,.375]);
});

test('resuming in the same audio clock tick still counts as a restart',async()=>{
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'blocked'});
  await flush();
  f.receive({paused:true});
  f.receive({paused:false});
  assert.deepEqual(f.offsets,[0,0]);
  assert.equal(f.packets.at(-1),'audio resumed 0');
});

test('a short foreground onset also blocks a stale explicit Resume before the five-frame hold',async()=>{
  for(const frames of [2,3,4]){
    const {f}=await quietHold();
    f.receive({paused:true,throughMs:900});
    for(let i=0;i<frames;i++)f.frame();
    f.receive({paused:false,fromMs:600,throughMs:900});
    assert.deepEqual(f.offsets,[0]);
    for(let i=0;i<10;i++)f.frame(new Int16Array(320));
    f.receive({continueHeld:true,fromMs:600,throughMs:900});
    assert.deepEqual(f.offsets,[0]);
    for(const malformed of [{},{fromMs:1000,throughMs:990},{throughMs:1100}]){
      f.receive({continueHeld:true,...malformed});
      assert.deepEqual(f.offsets,[0]);
    }
    f.receive({continueHeld:true,fromMs:920,throughMs:1100});
    assert.deepEqual(f.offsets,[0,.375]);
  }
});

test('a long acknowledgment cannot restart a held answer, even when its final covers all speech',async()=>{
  for(const span of [1000,1001,1176]){
    const {f,button}=await quietHold();
    // The local hold began at 100 ms. Simulate a long decoder delay for
    // both short and long final transcripts. Use audio time, not arrival.
    for(let i=0;i<65;i++)f.frame(new Int16Array(320));
    f.receive({resume:true,acknowledgment:true,throughMs:100+span});
    assert.deepEqual(f.offsets,span<=1000?[0,.375]:[0]);
    if(span>1000){
      assert.equal(button.disabled,false);
      f.receive({continueHeld:true,fromMs:1500,throughMs:2050});
      assert.deepEqual(f.offsets,[0,.375]);
    }
  }
});

test('an independently checked quiet acknowledgment can release a slow single voice',async()=>{
  const {f}=await quietHold();
  for(let i=0;i<20;i++)f.frame(new Int16Array(320));
  f.receive({softResume:true,throughMs:1120});
  assert.deepEqual(f.offsets,[0,.375]);
});

test('a replay frame forwards only the selected PCM view',async()=>{
  const packets=[];
  const f=setup({onPacket:data=>{if(typeof data!=='string')packets.push(data);}});
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  const pcm=new Int16Array(960).fill(9000);
  const selected=pcm.subarray(320,640).fill(0);
  f.frame(selected);
  assert.equal(packets.at(-1).byteLength,640);
  assert.ok(new Int16Array(packets.at(-1)).every(sample=>sample===0));
});
