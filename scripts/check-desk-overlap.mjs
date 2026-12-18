// Test the actual desk router and ASR, with a virtual playback sink and Jira
// transport. The local David fixture asks about blockers before every case.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
import {setup,deskOnsetMs,deskMetrics,checkResume,stopPlayback} from './desk-fixture.mjs';

const pairs=Number(process.argv[2]);
const strict=process.argv.includes('--strict');
assert.ok(Number.isInteger(pairs) && pairs>0 && pairs<=30);
const pcm=readFileSync(0);
const rate=32; // bytes / ms
assert.equal(pcm.length,2*pairs*3000*rate);
const wav=readFileSync('work/desk-controls.wav');
assert.equal(wav.readUInt32LE(24),16000);
assert.equal(wav.readUInt16LE(22),1);
assert.equal(wav.readUInt16LE(34),16);
const offset=wav.indexOf('data',36)+8;
assert.ok(offset===44||offset===46);
const lead=4000;
const question=wav.subarray(offset,offset+lead*rate);
assert.equal(question.length,lead*rate);
const duration=lead+3000;
const onsets=[],offsets=[],log=[];
let start,throughMs,inputMs=0;
function record(type){
  log.push({type,ms:performance.now()-start,inputMs,throughMs});
}
let outbound;
const desk=setup({onPacket(packet){
  if(typeof packet!=='string')outbound=Buffer.from(packet);
  else if(packet.startsWith('audio '))record('audio-'+packet.split(' ')[1]);
}});
desk.ui('consent').checked=true;
await desk.ui('start').onclick();
async function* frames(){
  start=performance.now();
  for(let i=0;i<2*pairs;i++){
    const clip=pcm.subarray(i*3000*rate,(i+1)*3000*rate);
    const offsetMs=deskOnsetMs(clip,i>=pairs);
    offsets.push(offsetMs);
    const data=Buffer.concat([question,clip]);
    for(let pos=0;pos<data.length;pos+=640){
      const wait=start+i*duration+pos/rate-performance.now();
      if(wait>0)await sleep(wait);
      // Timestamp the frame carrying the onset, including its in-frame offset.
      const delta=lead+offsetMs-pos/rate;
      if(delta>=0 && delta<20)onsets.push(performance.now()-start+delta);
      inputMs=i*duration+pos/rate+20;
      outbound=undefined;
      desk.frame(new Int16Array(data.buffer.slice(data.byteOffset+pos,data.byteOffset+pos+640)));
      assert.equal(outbound?.length,640);
      desk.advance(.02);
      yield outbound;
    }
  }
  // The decoder may drain after input ends. Never credit that extra time
  // to the last case, which has the same budget as every preceding one.
  inputMs=Infinity;
}
globalThis.mockDesk={input:frames(),end(){},notify(m){
  if(m.cancel)record('cancel');
  if(m.clip)record('clip');
  if(m.paused)record('pause');
  // Distinguish a missing transcript from a rejected or late release.
  // Record only timing metadata, never the recognized text.
  if(m.resume||m.softResume){
    const kind=m.softResume?'soft':'final';
    record(kind+'-resume-request');
    if(Number.isFinite(m.throughMs))record(kind+'-through-'+m.throughMs);
  }
  // Web Audio reports a resume synchronously inside this exact request.
  // A late request that the desk rejects must not count against the next turn.
  throughMs=m.throughMs;
  try{desk.receive(m);}finally{throughMs=undefined;}
}};
globalThis.mockLink={send(cmd,reply){
  record(cmd);
  if(reply)setTimeout(()=>reply('blocked'),80);
},async flush(){}};
let intercepted=0;
registerHooks({load(url,context,next){
  const source=url.endsWith('/scripts/vivic-link.mjs')?'export const connectSender=()=>globalThis.mockLink;':
    url.endsWith('/scripts/vivic-desk.mjs')?'export const openDesk=()=>globalThis.mockDesk;':null;
  if(!source)return next(url,context);
  intercepted++;
  return {source,format:'module',shortCircuit:true};
}});
await Promise.all([import('./vivic-link.mjs'),import('./vivic-desk.mjs')]);
assert.equal(intercepted,2);
process.argv=[process.execPath,'vivic-stream.mjs','--desk','--jira'];
await import('./vivic-stream.mjs');
await sleep(100);
assert.equal(onsets.length,2*pairs);
const errors=[],results=[];
for(const [i,at] of onsets.entries()){
  const events=log.filter(e=>e.ms>=i*duration && (i===onsets.length-1||e.ms<(i+1)*duration));
  const cue=events.find(e=>e.type==='clip');
  const after=events.filter(e=>cue && e.ms>=cue.ms);
  const cancels=after.filter(e=>e.type==='cancel'||e.type==='pause');
  const stops=after.filter(e=>e.type==='stop');
  const audio=after.filter(e=>e.type.startsWith('audio-')).map(e=>e.type);
  const reasons=[];
  const playing=after.find(e=>e.type==='audio-playing');
  if(!cue||!playing||playing.ms>=at||events.filter(e=>e.type==='blockers').length!==1)reasons.push('missing or late reply');
  if(events.filter(e=>e.type==='clip').length!==1)reasons.push('reply count');
  if(audio[0]!=='audio-playing')reasons.push('no virtual playback');
  if(i<pairs){
    if(audio.at(-1)!=='audio-cancelled'||audio.includes('audio-resumed'))reasons.push('playback not discarded');
    if(cancels.length!==1||cancels[0].ms<at)reasons.push('cancel count or timing');
    if(stops.length!==1||stops[0].ms<at)reasons.push('stop count or timing');
  }else if(cancels.length||stops.length||after.some(e=>e.type==='interrupt')||
    !['audio-playing','audio-resumed'].includes(audio.at(-1)))reasons.push('false interruption');
  if(i>=pairs){
    const issue=checkResume(after,i*duration+lead+offsets[i],(i+1)*duration);
    if(issue)reasons.push(issue);
  }
  if(reasons.length)errors.push({i,reasons});
  const elapsed=e=>e?Math.round(e.ms-at):null;
  const cancelled=after.find(e=>e.type==='audio-cancelled');
  results.push({i,expected:i<pairs?'stop':'ack',cancelMs:cancelled?cancelled.ms-at:null,audio,reasons});
  console.log(JSON.stringify({i,offsetMs:offsets[i],expected:i<pairs?'stop':'ack',
    pauseMs:elapsed(after.find(e=>e.type==='audio-paused')),
    resumeMs:elapsed(after.find(e=>e.type==='audio-resumed')),
    resumeThroughMs:after.find(e=>e.type==='audio-resumed')?.throughMs??null,
    cancelMs:elapsed(cancelled),
    stopMs:elapsed(stops[0]),events:events.map(e=>[e.type,elapsed(e)]),reasons}));
}
const metrics=deskMetrics(results,pairs);
console.log('Stop playback',JSON.stringify(stopPlayback(results)));
console.log('Virtual desk',JSON.stringify(metrics));
assert.deepEqual(errors,[]);
if(strict)assert.ok(metrics.pass,'Virtual desk latency exceeded the target');
