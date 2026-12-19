// Offline integration probe. Replace only the desk socket and Forge transport.
// Real local ASR, keyword detector, Vivic session and meeting router.
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {setup,playbackMismatch} from './desk-fixture.mjs';
const speech=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`
  $ErrorActionPreference='Stop'
  Add-Type -AssemblyName System.Speech
  $s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
  $fmt=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
  try{
    $s.SelectVoice('Microsoft David Desktop')
    $s.SetOutputToWaveFile((Join-Path (Get-Location) 'work/desk-controls.wav'),$fmt)
    foreach($line in @('Hey Relay, what is blocking us?','Pause playback.','Sounds good.','Resume.','Who owns it?','Stop.')){
      $s.Speak($line)
      $p=[System.Speech.Synthesis.PromptBuilder]::new()
      $p.AppendBreak([TimeSpan]::FromMilliseconds(1300))
      $s.Speak($p)
    }
  }finally{$s.Dispose()}
`],{windowsHide:true});
assert.equal(speech.status,0,speech.stderr?.toString());
const recover=process.argv[2]==='--recover';
const gap=recover?undefined:process.argv[2];
if(gap!==undefined)assert.ok(['540','580'].includes(gap),'Expected a Stop gap of 540 or 580 ms');
let bytes=readFileSync('work/desk-controls.wav');
const offset=bytes.indexOf('data',36)+8; assert.ok(offset===44||offset===46);
if(gap||recover){
  // Keep the same question and Stop, including any quiet syllables inside
  // either phrase. Find the six phrases from their long synthesis pauses.
  const spans=[];
  for(let pos=offset;pos+640<=bytes.length;pos+=640){
    let energy=0;
    for(let i=pos;i<pos+640;i+=2)energy+=bytes.readInt16LE(i)**2;
    if(energy<=320*32768**2*.0001)continue;
    if(!spans.length||pos-spans.at(-1).end>600*32)spans.push({start:pos});
    spans.at(-1).end=pos+640;
  }
  assert.equal(spans.length,6,'Expected six distinct David phrases');
  if(recover){
    // A short nonverbal sound holds playback without a spoken Pause.
    // Reuse the unchanged Resume and Stop utterances from the fixture.
    const burst=Buffer.alloc(120*32);
    for(let i=0;i<burst.length/2;i++)burst.writeInt16LE(Math.round(4200*Math.sin(i*.29)),i*2);
    bytes=Buffer.concat([bytes.subarray(0,offset+4000*32),burst,Buffer.alloc(900*32),
      bytes.subarray(spans[3].start,spans[3].end),Buffer.alloc(2200*32),
      bytes.subarray(spans[5].start,spans[5].end),Buffer.alloc(2500*32)]);
  }else bytes=Buffer.concat([bytes.subarray(0,spans[0].end),Buffer.alloc(Number(gap)*32),
    bytes.subarray(spans[5].start,spans[5].end+60*32),Buffer.alloc(3000*32)]);
}
const messages=[],commands=[];
let outgoing,onAudio;
const audio=[];
const transitions=[];
const desk=!gap?setup({onSource:action=>transitions.push({type:'source-'+action}),onPacket(packet){
  if(typeof packet!=='string')outgoing=Buffer.from(packet);
  else if(packet.startsWith('audio ')){
    transitions.push({type:'audio-'+packet.split(' ')[1]});
    audio.push(packet);
    onAudio?.(packet);
  }
}}):null;
if(desk){
  desk.ui('consent').checked=true;
  await desk.ui('start').onclick();
}
let stoppedAt,stoppedAudio;
const callbacks=[];
async function* frames(){
  const start=performance.now();
  const lag=[];
  for(let pos=offset;pos<bytes.length;pos+=640){
    const due=start+(pos-offset)/32;
    const remaining=due-performance.now();
    // A zero-delay Windows timer still yields a scheduling tick. When
    // late, feed queued frames directly, retaining every sample.
    if(remaining>0)await sleep(remaining);
    lag.push(Math.max(0,performance.now()-due));
    let frame=bytes.subarray(pos,pos+640);
    if(desk && frame.length<640)frame=Buffer.concat([frame,Buffer.alloc(640-frame.length)]);
    if(desk){
      outgoing=null;
      // The worklet posts a completed frame. Advance the virtual audio
      // clock first so a pause on this packet includes its last 20 ms.
      desk.advance(.02);
      desk.frame(new Int16Array(frame.buffer.slice(frame.byteOffset,frame.byteOffset+640)));
      assert.deepEqual(outgoing,frame);
      yield outgoing;
    }else yield frame;
  }
  const end=lag.at(-1);
  lag.sort((a,b)=>a-b);
  console.error('PCM input lag ms', {
    p95:Math.round(lag[Math.ceil(.95*lag.length)-1]),
    max:Math.round(lag.at(-1)),end:Math.round(end)
  });
}
globalThis.attachDesk=(_,options)=>{
  onAudio=options?.onAudio;
  return globalThis.probeDesk;
};
globalThis.probeDesk={input:frames(),notify(m){
  messages.push(m);
  const before=audio.length;
  desk?.receive(m);
  if(desk && m.continueHeld){
    assert.deepEqual(audio.slice(0,before).map(p=>p.split(' ')[1]),['playing','paused']);
    assert.equal(audio.length,before+1);
    assert.match(audio[before],/^audio resumed \d+$/);
    assert.ok(Number(audio[before].split(' ')[2])>=m.throughMs);
  }
},end(){}};
globalThis.probeLink={send(cmd,cue){
  commands.push(cmd);
  if(cmd==='stop' && stoppedAt===undefined){
    stoppedAt=messages.length;
    stoppedAudio=audio.length;
  }
  if(cue)callbacks.push(sleep(80).then(()=>cue(cmd==='owner'?'person':'blocked')));
},async flush(){}};
let intercepted=0;
registerHooks({load(url,context,next){
  const source=url.endsWith('/scripts/vivic-link.mjs')?'export const connectSender=()=>globalThis.probeLink;':
    url.endsWith('/scripts/vivic-desk.mjs')?'export const openDesk=globalThis.attachDesk;':null;
  if(!source)return next(url,context);
  intercepted++;
  return {source,format:'module',shortCircuit:true};
}});
await Promise.all([import('./vivic-link.mjs'),import('./vivic-desk.mjs')]);
assert.equal(intercepted,2);
process.argv=[process.execPath,'vivic-stream.mjs','--desk','--jira'];
await import('./vivic-stream.mjs');
// Await every simulated Jira callback, including any queued before Stop.
await Promise.all(callbacks);
await sleep(100);
assert.equal(playbackMismatch(transitions),null);
assert.ok(Number.isInteger(stoppedAt),'missing stop command');
assert.ok(!messages.slice(stoppedAt).some(m=>m.clip),'late reply after stop');
assert.ok(!audio.slice(stoppedAudio).some(line=>/^audio (playing|resumed|manual-resume) /.test(line)),
  'playback restarted after stop');
console.error(messages.filter(m=>m.text||m.clip),commands);
if(recover){
  console.error('Virtual playback',audio);
  assert.deepEqual(commands,['blockers','stop']);
  assert.deepEqual(audio.map(p=>p.split(' ')[1]),['playing','paused','resumed','paused','cancelled']);
  assert.equal(messages.filter(m=>m.continueHeld).length,1);
  assert.equal(desk.offsets.length,2);
  assert.ok(desk.offsets[1]>0);
}else if(gap){
  assert.deepEqual(commands,['stop']);
  assert.deepEqual(messages.filter(m=>m.clip),[]);
  assert.deepEqual(messages.filter(m=>m.text).map(m=>m.label),['Question cancelled','control']);
}else{
  assert.deepEqual(messages.filter(m=>'paused' in m).map(m=>m.paused),[true,false]);
  console.error('Virtual playback',audio,'offsets',desk.offsets);
  const late=messages.some(m=>m.label==='Question cancelled');
  assert.equal(late,false,'Owner question safely cancelled but the six-turn sequence did not finish');
  assert.deepEqual(messages.filter(m=>m.text).map(m=>m.label),
    ['Jira · blockers','Playback paused','ack','Resume requested','Jira · owner','control']);
  assert.deepEqual(messages.filter(m=>m.clip).map(m=>m.clip),['blocked','person']);
  assert.deepEqual(commands.filter(c=>c!=='interrupt'),['blockers','owner','stop']);
  assert.deepEqual(audio.map(p=>p.split(' ')[1]),['playing','paused','resumed','paused','cancelled','playing','paused','cancelled']);
  const [started,held,resumed]=audio.map(p=>Number(p.split(' ')[2]));
  assert.ok(held>started && resumed>held);
  assert.equal(desk.offsets.length,3);
  assert.equal(desk.offsets[0],0);
  assert.ok(Math.abs(desk.offsets[1]*1000-(held-started))<1,'Resume must continue the same audio offset');
  assert.equal(desk.offsets[2],0);
  assert.ok(resumed>=messages.find(m=>m.paused===false).throughMs,'Premature resume');
}
