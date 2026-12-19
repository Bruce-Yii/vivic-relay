// Test the actual desk router and ASR, with a virtual playback sink and Jira
// transport. The local David fixture asks about blockers before every case.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {setTimeout as sleep} from 'node:timers/promises';
import {deskWindow,setup,deskOnsetMs,deskMetrics,deskTimings,checkResume,stopPlayback,restarted,playbackMismatch} from './desk-fixture.mjs';

const pairs=Number(process.argv[2]);
const strict=process.argv.includes('--strict');
const pcm=readFileSync(0);
const rate=32; // bytes / ms
const backgrounds=process.argv.includes('--backgrounds');
assert.ok(Number.isInteger(pairs) && pairs>0 && (backgrounds?pairs===408:pairs<=30));
const withSpeech=backgrounds && process.argv.includes('--with-speech');
assert.equal(pcm.length,pairs*rate*(withSpeech?2000:backgrounds?1000:6000));

async function firstPause(clip,gain){
  const f=setup();
  f.ui('consent').checked=true;
  await f.ui('start').onclick();
  f.receive({clip:'blocked'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(f.actions,['start']);
  for(let pos=0;pos<clip.length;pos+=640){
    const samples=Int16Array.from({length:320},(_,j)=>gain*clip.readInt16LE(pos+2*j));
    f.advance(.02);
    f.frame(samples);
    if(f.actions.includes('stop'))return (pos+640)/rate;
  }
  return null;
}

async function noisySpeech(){
  const counts={clips:pairs,early:0,by500:0,late:0,missing:0};
  const rows=[];
  for(let i=0;i<pairs;i++){
    const clip=pcm.subarray(i*2000*rate,(i+1)*2000*rate);
    const pause=await firstPause(clip,1);
    rows.push({i,pause});
    if(pause===null)counts.missing++;
    else if(pause<=400)counts.early++;
    else if(pause<=900)counts.by500++;
    else counts.late++;
  }
  if(process.argv.includes('--trace'))console.log(JSON.stringify(rows));
  console.log(JSON.stringify(counts));
}

async function backgroundSweep(){
  for(const level of ['original',700]){
    const holds=[];
    for(let i=0;i<pairs;i++){
      const clip=pcm.subarray(i*1000*rate,(i+1)*1000*rate);
      let energy=0,peak=0;
      for(let pos=0;pos<clip.length;pos+=2){
        const x=clip.readInt16LE(pos);
        energy+=x*x;
        peak=Math.max(peak,Math.abs(x));
      }
      const gain=level==='original'||!peak?1:Math.min(level/Math.sqrt(energy/16000),32767/peak);
      const pause=await firstPause(clip,gain);
      if(pause!==null)holds.push({i,pause});
    }
    if(process.argv.includes('--trace'))console.log(JSON.stringify(holds));
    console.log(JSON.stringify({level,clips:pairs,holds:holds.length}));
  }
}

// Isolate the speculative local hold from ASR and cancellation. Some Yes
// partners start first. A hold before Stop is never a keyword detection.
async function gainSweep(){
  for(const gain of [1,.5,.25,.125]){
    const rows=[];
    for(let i=0;i<pairs;i++){
      const clip=pcm.subarray(i*3000*rate,(i+1)*3000*rate);
      const voice=deskOnsetMs(clip,true);
      const pause=await firstPause(clip,gain);
      assert.ok(pause===null||pause>=voice,'paused before either voice');
      rows.push({i,voiceMs:voice,pauseMs:pause,fromStopMs:pause===null?null:pause-400});
    }
    const counts={gain,pairs,beforeStop:0,by500:0,late:0,missing:0};
    for(const {fromStopMs:t} of rows){
      // A frame ending exactly at the Stop boundary contains none of it.
      if(t===null)counts.missing++;
      else if(t<=0)counts.beforeStop++;
      else if(t<=500)counts.by500++;
      else counts.late++;
    }
    if(process.argv.includes('--trace'))console.log(JSON.stringify(rows));
    console.log(JSON.stringify(counts));
  }
}

if(withSpeech)await noisySpeech();
else if(backgrounds)await backgroundSweep();
else if(process.argv.includes('--gain-sweep'))await gainSweep();
else await stream();

async function stream(){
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
// Operator actions in known failed cases must never count as automatic hits.
const manual=process.argv.includes('--manual-recovery');
if(manual)assert.ok(!strict && pairs===24);
const schedule=manual?[0,1,4,28]:Array.from({length:2*pairs},(_,i)=>i);
const commands=[];
const onsets=[],offsets=[],log=[];
let start,throughMs,inputMs=0;
function record(type){
  log.push({type,ms:performance.now()-start,inputMs,throughMs});
}
let outbound,onAudio;
const desk=setup({onSource:action=>record('source-'+action),onPacket(packet){
  if(typeof packet!=='string')outbound=Buffer.from(packet);
  else if(packet.startsWith('audio ')){
    onAudio?.(packet);
    record('audio-'+packet.split(' ')[1]);
  }
}});
desk.ui('consent').checked=true;
await desk.ui('start').onclick();
async function* frames(){
  start=performance.now();
  for(const [i,index] of schedule.entries()){
    const clip=pcm.subarray(index*3000*rate,(index+1)*3000*rate);
    const offsetMs=deskOnsetMs(clip,index>=pairs);
    let acted=false,available=0;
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
      if(manual && !acted && pos/rate>=lead+offsetMs){
        const button=desk.ui('continueReply');
        available=button.hidden||button.disabled?0:available+1;
        if(available===11){
          const resume=index>=pairs;
          const before=commands.length;
          record('operator');
          let handled=false;
          desk.key({key:resume?'Enter':'Escape',shiftKey:resume,preventDefault(){handled=true;}});
          assert.ok(handled);
          assert.equal(commands.length,before);
          acted=true;
        }
      }
      yield outbound;
    }
  }
  // The decoder may drain after input ends. Never credit that extra time
  // to the last case, which has the same budget as every preceding one.
  inputMs=Infinity;
}
globalThis.attachTestDesk=(_,options)=>{
  onAudio=options?.onAudio;
  return globalThis.mockDesk;
};
globalThis.mockDesk={input:frames(),end(){},notify(m){
  if(m.cancel)record('cancel');
  if(m.clip)record('clip');
  if(m.paused)record('pause');
  if(m.paused===false)record('explicit-resume-request');
  if(m.continueHeld)record('continue-held-request');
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
  commands.push(cmd);
  record(cmd);
  if(reply)setTimeout(()=>reply('blocked'),80);
},async flush(){}};
let intercepted=0;
registerHooks({load(url,context,next){
  const source=url.endsWith('/scripts/vivic-link.mjs')?'export const connectSender=()=>globalThis.mockLink;':
    url.endsWith('/scripts/vivic-desk.mjs')?'export const openDesk=globalThis.attachTestDesk;':null;
  if(!source)return next(url,context);
  intercepted++;
  return {source,format:'module',shortCircuit:true};
}});
await Promise.all([import('./vivic-link.mjs'),import('./vivic-desk.mjs')]);
assert.equal(intercepted,2);
process.argv=[process.execPath,'vivic-stream.mjs','--desk','--jira'];
await import('./vivic-stream.mjs');
await sleep(100);
assert.equal(onsets.length,schedule.length);
assert.equal(playbackMismatch(log),null,'Playback report and virtual source disagree: '+playbackMismatch(log));
if(manual){
  for(const [i,index] of schedule.entries()){
    const {events,late}=deskWindow(log,i,duration,i===schedule.length-1);
    assert.deepEqual(late,[],'Actions after manual trial: '+late.join(', '));
    const cue=events.find(e=>e.type==='clip');
    const after=events.filter(e=>cue && e.ms>=cue.ms);
    const act=after.find(e=>e.type==='operator');
    const expected=index>=pairs?'audio-manual-resume':'audio-cancelled';
    const audio=after.filter(e=>e.type.startsWith('audio-')).map(e=>e.type);
    console.log(JSON.stringify({index,operatorMs:act?Math.round(act.ms-onsets[i]):null,audio}));
    assert.equal(events.filter(e=>e.type==='clip').length,1);
    assert.ok(act && act.ms>onsets[i]);
    assert.deepEqual(audio,['audio-playing','audio-paused',expected]);
    assert.equal(after[after.indexOf(act)+1]?.type,expected);
  }
  assert.equal(commands.filter(c=>c==='blockers').length,schedule.length);
  assert.ok(commands.every(c=>c==='blockers'||c==='interrupt'));
  console.log('Scripted manual recovery only',JSON.stringify({cases:schedule.length,commands}));
  return;
}
const errors=[],results=[];
for(const [i,at] of onsets.entries()){
  const {events,late}=deskWindow(log,i,duration,i===onsets.length-1);
  const cue=events.find(e=>e.type==='clip');
  const after=events.filter(e=>cue && e.ms>=cue.ms);
  const cancels=after.filter(e=>e.type==='cancel'||e.type==='pause');
  const stops=after.filter(e=>e.type==='stop');
  const audio=after.filter(e=>e.type.startsWith('audio-')).map(e=>e.type);
  const reasons=late.length?['late actions: '+late.join(', ')]:[];
  const playing=after.find(e=>e.type==='audio-playing');
  if(!cue||!playing||playing.ms>=at||events.filter(e=>e.type==='blockers').length!==1)reasons.push('missing or late reply');
  if(events.filter(e=>e.type==='clip').length!==1)reasons.push('reply count');
  if(audio[0]!=='audio-playing')reasons.push('no virtual playback');
  if(i<pairs){
    if(audio.at(-1)!=='audio-cancelled'||restarted(audio))reasons.push('playback not discarded');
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
  results.push({i,expected:i<pairs?'stop':'ack',cancelMs:cancelled?cancelled.ms-at:null,
    pauseMs:after.find(e=>e.type==='audio-paused')?.ms-at,audio,reasons});
  console.log(JSON.stringify({i,offsetMs:offsets[i],expected:i<pairs?'stop':'ack',
    pauseMs:elapsed(after.find(e=>e.type==='audio-paused')),
    resumeMs:elapsed(after.find(e=>e.type==='audio-resumed')),
    resumeThroughMs:after.find(e=>e.type==='audio-resumed')?.throughMs??null,
    cancelMs:elapsed(cancelled),
    stopMs:elapsed(stops[0]),events:events.map(e=>[e.type,elapsed(e)]),reasons}));
}
const metrics=deskMetrics(results,pairs);
console.log('Virtual timing',JSON.stringify(deskTimings(results)));
console.log('Stop playback',JSON.stringify(stopPlayback(results)));
console.log('Virtual desk',JSON.stringify(metrics));
assert.deepEqual(errors,[]);
if(strict)assert.ok(metrics.pass,'Virtual desk latency exceeded the target');
}
