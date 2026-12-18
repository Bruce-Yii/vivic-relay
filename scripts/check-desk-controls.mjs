// Offline integration probe. Replace only the desk socket and Forge transport.
// Real local ASR, keyword detector, Vivic session and meeting router.
import {registerHooks} from 'node:module';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {setTimeout as sleep} from 'node:timers/promises';
import assert from 'node:assert/strict';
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
const bytes=readFileSync('work/desk-controls.wav');
const offset=bytes.indexOf('data',36)+8; assert.ok(offset===44||offset===46);
const messages=[],commands=[];
let stoppedAt;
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
    yield bytes.subarray(pos,pos+640);
  }
  const end=lag.at(-1);
  lag.sort((a,b)=>a-b);
  console.error('PCM input lag ms', {
    p95:Math.round(lag[Math.ceil(.95*lag.length)-1]),
    max:Math.round(lag.at(-1)),end:Math.round(end)
  });
}
globalThis.probeDesk={input:frames(),notify:m=>messages.push(m),end(){}};
globalThis.probeLink={send(cmd,cue){
  commands.push(cmd);
  if(cmd==='stop')stoppedAt=messages.length;
  if(cue)setTimeout(()=>cue(cmd==='owner'?'person':'blocked'),80);
},async flush(){}};
let intercepted=0;
registerHooks({load(url,context,next){
  const source=url.endsWith('/scripts/vivic-link.mjs')?'export const connectSender=()=>globalThis.probeLink;':
    url.endsWith('/scripts/vivic-desk.mjs')?'export const openDesk=()=>globalThis.probeDesk;':null;
  if(!source)return next(url,context);
  intercepted++;
  return {source,format:'module',shortCircuit:true};
}});
await Promise.all([import('./vivic-link.mjs'),import('./vivic-desk.mjs')]);
assert.equal(intercepted,2);
process.argv=[process.execPath,'vivic-stream.mjs','--desk','--jira'];
await import('./vivic-stream.mjs');
await sleep(100); // Also observe callbacks still pending when the stream drains.
assert.ok(Number.isInteger(stoppedAt),'missing stop command');
assert.ok(!messages.slice(stoppedAt).some(m=>m.clip),'late reply after stop');
console.error(messages.filter(m=>m.text||m.clip),commands);
assert.deepEqual(messages.filter(m=>'paused' in m).map(m=>m.paused),[true,false]);
const late=messages.some(m=>m.label==='Question cancelled');
assert.deepEqual(messages.filter(m=>m.text).map(m=>m.label),
  ['Jira · blockers','Playback paused','ack','Resume requested',late?'Question cancelled':'Jira · owner','control']);
assert.deepEqual(messages.filter(m=>m.clip).map(m=>m.clip),late?['blocked']:['blocked','person']);
assert.deepEqual(commands.filter(c=>c!=='interrupt'),late?['blockers','stop']:['blockers','owner','stop']);
