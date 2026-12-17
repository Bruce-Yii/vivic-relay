import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as flush} from 'node:timers/promises';
const code=readFileSync(new URL('./desk/desk.js',import.meta.url),'utf8');

function setup({aec=true,pending}={}){
  const elements={},packets=[],constraints=[],actions=[];
  let socket,worklet,stops=0;
  const track={enabled:true,stop(){stops++;},getSettings:()=>({echoCancellation:aec})};
  const stream={getAudioTracks:()=>[track],getTracks:()=>[track]};
  const ui=id=>elements[id]??={files:[],append(){},appendChild:e=>e};
  const match=vm.runInNewContext(code+'\nmatchesPlayback',{
    document:{getElementById:ui,querySelector:()=>({content:'test'}),createElement:()=>({style:{}})},
    location:{host:'localhost'},window:{addEventListener(){}},setInterval(){},clearInterval(){},
    WebSocket:class{constructor(){socket=this;}readyState=1;send(b){packets.push(b);}close(){}},
    fetch:async()=>({arrayBuffer:async()=>new ArrayBuffer(8)}),
    AudioContext:class{currentTime=1;resume(){} close(){} audioWorklet={addModule(){}};createMediaStreamSource(){return {connect(){}};}
      decodeAudioData(){return {};}
      createBufferSource(){return {connect(){},start(){actions.push('start');},stop(){actions.push('stop');}};}},
    AudioWorkletNode:class{constructor(){worklet=this;}port={};connect(){}disconnect(){}},
    navigator:{mediaDevices:{async getUserMedia(options){constraints.push(options);await pending;return stream;}}}
  });
  const receive=event=>socket.onmessage({data:JSON.stringify(event)});
  receive({ready:true});
  return {ui,packets,track,constraints,actions,receive,match,get stops(){return stops;},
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
