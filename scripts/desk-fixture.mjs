// The production browser desk with simulated Web Audio and local transport.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('./desk/desk.js',import.meta.url),'utf8');

export function setup({aec=true,pending,reference,onPacket,onSource}={}){
  const listeners={},elements={},packets=[],constraints=[],actions=[];
  const offsets=[];
  let socket,worklet,clock,stops=0;
  const track={enabled:true,stop(){stops++;},getSettings:()=>({echoCancellation:aec})};
  const stream={getAudioTracks:()=>[track],getTracks:()=>[track]};
  const ui=id=>elements[id]??={files:[],children:[],click(){if(!this.disabled)this.onclick?.();},append(){},appendChild:e=>e,
    prepend(item){this.children.unshift(item);},
    get lastChild(){return {remove:()=>this.children.pop()};}};
  const match=vm.runInNewContext(code+'\nmatchesPlayback',{
    document:{getElementById:ui,querySelector:()=>({content:'test'}),createElement:()=>({style:{},append(){}}),createTextNode:t=>t},
    location:{host:'localhost'},window:{addEventListener(type,fn){listeners[type]=fn;}},setInterval(){},clearInterval(){},
    WebSocket:class{constructor(){socket=this;}readyState=1;send(b){if(onPacket)onPacket(b);else packets.push(b);}close(){}},
    fetch:async()=>({arrayBuffer:async()=>new ArrayBuffer(8)}),
    AudioContext:class{constructor(){clock=this;}currentTime=1;resume(){} close(){} audioWorklet={addModule(){}};createMediaStreamSource(){return {connect(){}};}
      decodeAudioData(){return reference?{sampleRate:16000,getChannelData:()=>reference}:{};}
      createBufferSource(){return {connect(){},start(_,offset){offsets.push(offset);actions.push('start');onSource?.('start');},stop(){actions.push('stop');onSource?.('stop');}};}},
    AudioWorkletNode:class{constructor(){worklet=this;}port={};connect(){}disconnect(){}},
    navigator:{mediaDevices:{async getUserMedia(options){constraints.push(options);await pending;return stream;}}}
  });
  const receive=event=>socket.onmessage({data:JSON.stringify(event)});
  receive({ready:true});
  return {ui,packets,track,key:event=>listeners.keydown(event),constraints,actions,offsets,receive,match,get stops(){return stops;},
    advance(seconds){clock.currentTime+=seconds;},
    frame(samples=new Int16Array(320).fill(12345)){
      const {buffer,byteOffset,byteLength}=samples;
      const data=byteLength===buffer.byteLength?buffer:buffer.slice(byteOffset,byteOffset+byteLength);
      worklet.port.onmessage({data});
    }};
}

// The virtual sink has no natural end. Compare every source transition
// against the corresponding desk message, including inter-trial gaps.
export function playbackMismatch(log){
  let active=false,pending=null;
  for(const {type} of log){
    if(type==='source-start'||type==='source-stop'){
      if(pending||active===(type==='source-start'))return 'unexpected '+type;
      pending=type;
    }else if(['audio-playing','audio-resumed','audio-manual-resume'].includes(type)){
      if(pending!=='source-start')return 'missing source start';
      active=true;
      pending=null;
    }else if(type==='audio-paused'||type==='audio-cancelled'){
      if(type==='audio-cancelled'&&!active&&!pending)continue;
      if(pending!=='source-stop')return 'missing source stop';
      active=false;
      pending=null;
    }else if(pending)return 'unreported '+pending;
  }
  return pending?'unreported '+pending:null;
}

// Each Stop starts at 400 ms. Some control cohorts retain the affirmative's
// original lead, so recover its actual offset from the trimmed mono PCM.
export function deskOnsetMs(pcm,control){
  if(!control)return 400;
  for(let i=0;i<pcm.length;i+=2){
    if(pcm.readInt16LE(i)!==0)return i/32;
  }
  throw new Error('An isolated control must contain speech');
}

// Use the same half-open wall-clock window for every trial. The decoder
// can still send actions after the final frame. Report these separately
// so they cannot rescue a miss or hide an extra interruption.
export function deskWindow(log,index,duration,last=false){
  const start=index*duration,end=start+duration;
  const events=[],late=[];
  for(const e of log){
    if(e.ms<start)continue;
    if(e.ms<end && Number.isFinite(e.inputMs))events.push(e);
    else if(last && /^(?:source-|audio-|stop$|cancel$|pause$|interrupt$|clip$|blockers$)/.test(e.type))late.push(e.type);
  }
  return {events,late};
}

// Virtual cancellation is separate from keyword recognition and physical
// silence. Exclude failed cases from latency but never from the verdict.
export function deskMetrics(rows,pairs){
  if(!Number.isInteger(pairs)||pairs<1||rows.length!==pairs*2 ||
     rows.some((r,i)=>r.i!==i||r.expected!==(i<pairs?'stop':'ack'))){
    throw new Error('Incomplete or unordered desk replay');
  }
  const ok=rows.filter(r=>!r.reasons.length);
  const times=ok.filter(r=>r.expected==='stop').map(r=>r.cancelMs)
    .filter(t=>Number.isFinite(t)&&t>=0).sort((a,b)=>a-b);
  const n=times.length;
  const medianMs=n?(times[Math.floor((n-1)/2)]+times[Math.floor(n/2)])/2:null;
  const p95Ms=n?times[Math.ceil(.95*n)-1]:null;
  const acknowledgments=ok.filter(r=>r.expected==='ack').length;
  return {pairs,cancelled:n,acknowledgments,medianMs,p95Ms,
    pass:n===pairs&&acknowledgments===pairs&&medianMs<=500&&p95Ms<=900};
}

/** A response belongs to the PCM that caused it, not the decoder's finish time. */
export function checkResume(events,onsetMs,endMs){
  const resumes=events.filter(e=>e.type==='audio-resumed');
  if(!resumes.length)return events.some(e=>e.type==='audio-paused')?'unresolved hold':null;
  if(resumes.length!==1)return 'duplicate resume';
  const {throughMs,inputMs}=resumes[0];
  if(!Number.isFinite(throughMs)||!Number.isFinite(inputMs)||
     throughMs<=onsetMs||throughMs>inputMs||inputMs>endMs)return 'resume outside turn';
  return null;
}

// Use raw wall times, before rounding. A pause on the other voice is not a
// Stop detection. An acknowledgment may leave playback running throughout.
export function deskTimings(rows){
  const counts={beforeStop:0,by500:0,late:0,missing:0,ackResumed:0,ackContinuous:0,ackFailed:0};
  for(const {expected,pauseMs:t,reasons,audio} of rows){
    if(expected==='ack'){
      if(reasons.length)counts.ackFailed++;
      else if(audio.includes('audio-resumed'))counts.ackResumed++;
      else counts.ackContinuous++;
    }else if(!Number.isFinite(t))counts.missing++;
    else if(t<=0)counts.beforeStop++;
    else if(t<=500)counts.by500++;
    else counts.late++;
  }
  return counts;
}

// A second source start after the initial cue is a restart even when
// the audio clock had not advanced or the operator triggered it.
export function restarted(audio){
  return audio.some((type,i)=>type==='audio-resumed'||type==='audio-manual-resume'||
    (i>0 && type==='audio-playing'));
}

/** Count unsafe restarts and unresolved holds separately from confirmed stops. */
export function stopPlayback(rows){
  const stops=rows.filter(row=>row.expected==='stop');
  const resumed=[],held=[],other=[];
  for(const row of stops){
    if(restarted(row.audio))resumed.push(row.i);
    else if(row.audio.at(-1)==='audio-paused')held.push(row.i);
    else if(row.reasons.length)other.push(row.i);
  }
  return {trials:stops.length,resumed,held,other};
}
