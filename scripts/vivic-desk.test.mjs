import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as flush} from 'node:timers/promises';
const code=readFileSync(new URL('./desk/desk.js',import.meta.url),'utf8');

function setup({aec=true,pending,reference}={}){
  const elements={},packets=[],constraints=[],actions=[];
  let socket,worklet,clock,stops=0;
  const track={enabled:true,stop(){stops++;},getSettings:()=>({echoCancellation:aec})};
  const stream={getAudioTracks:()=>[track],getTracks:()=>[track]};
  const ui=id=>elements[id]??={files:[],append(){},appendChild:e=>e};
  const match=vm.runInNewContext(code+'\nmatchesPlayback',{
    document:{getElementById:ui,querySelector:()=>({content:'test'}),createElement:()=>({style:{}})},
    location:{host:'localhost'},window:{addEventListener(){}},setInterval(){},clearInterval(){},
    WebSocket:class{constructor(){socket=this;}readyState=1;send(b){packets.push(b);}close(){}},
    fetch:async()=>({arrayBuffer:async()=>new ArrayBuffer(8)}),
    AudioContext:class{constructor(){clock=this;}currentTime=1;resume(){} close(){} audioWorklet={addModule(){}};createMediaStreamSource(){return {connect(){}};}
      decodeAudioData(){return reference?{sampleRate:16000,getChannelData:()=>reference}:{};}
      createBufferSource(){return {connect(){},start(){actions.push('start');},stop(){actions.push('stop');}};}},
    AudioWorkletNode:class{constructor(){worklet=this;}port={};connect(){}disconnect(){}},
    navigator:{mediaDevices:{async getUserMedia(options){constraints.push(options);await pending;return stream;}}}
  });
  const receive=event=>socket.onmessage({data:JSON.stringify(event)});
  receive({ready:true});
  return {ui,packets,track,constraints,actions,receive,match,get stops(){return stops;},
    advance(seconds){clock.currentTime+=seconds;},
    frame(samples=new Int16Array(320).fill(12345)){worklet.port.onmessage({data:samples.buffer});}};
}

test('late residual audio matches its clip but a second speaker wins',()=>{
  const {match}=setup();
  const ref=Float32Array.from({length:24000},(_,i)=>Math.sin(i*.036+i*i*.000001)+.3*Math.sin(i*.17));
  const end=14000;
  const frame=Int16Array.from(ref.slice(end-8962,end-8962+320),x=>x*2200);
  assert.ok(match(frame,ref,end));
  const mixed=Int16Array.from(frame,(x,i)=>x+3600*Math.sin(i*.23));
  assert.equal(match(mixed,ref,end),false);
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
  f.receive({resume:true});
  f.receive({cancel:true});
  f.receive({resume:true});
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
