/**
 * Feed PCM16 into Vivic Live's unmodified RealtimeSession and local ASR.
 * Run with Node 24. Default input is synthetic; --stdin reads live 16 kHz mono.
 * Relay owns the dialogue. No remote model or Jira write credentials.
 */
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {availableParallelism,devNull,constants,setPriority} from 'node:os';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {setTimeout as sleep} from 'node:timers/promises';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const revision=process.env.RELAY_VIVIC_BASELINE==='1'?'vivic-live':'ae2f295f2';
const {loadConfig}=await import(`../work/vivic-live/${revision}/src/config.ts`);
const {RealtimeSession}=await import(`../work/vivic-live/${revision}/src/session.ts`);
const {LocalStreamingAsr}=await import(`../work/vivic-live/${revision}/src/providers/localSpeech.ts`);
const fastControl=revision==='vivic-live'?null:(await import(`../work/vivic-live/${revision}/src/controls.ts`)).classifyFastControl;
import {likelyReply,shouldRevise,delayedAck,overlapControl,stopEvidence,keywordStart,guardedAck,manualRecovery} from './vivic-floor.mjs';
import {makeRoom} from '../src/forge-app/src/live/room.js';
import {readMeeting} from '../src/forge-app/src/core/meeting.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const {connectSender}=await import('./vivic-link.mjs');
let capture,desk;
const desktop=process.argv.includes('--desk');
const timing=desktop||process.argv.includes('--timing');
if(desktop && (!process.argv.includes('--jira')||process.argv.includes('--mic')||process.argv.includes('--stdin')))
  throw Error('Use --desk --jira for a paired browser input.');
const sender=process.argv.includes('--jira')?connectSender(()=>{capture?.kill();desk?.end('Connection lost. Pair again.');}):null;
const ack=process.argv.includes('--ack');
const mic=process.argv.includes('--mic');
if(mic && (!sender || !process.argv.includes('--consent') || process.argv.includes('--stdin')))
  throw Error('Use --jira --mic --consent only with permission from everyone in the meeting.');
const duplex=process.argv.includes('--duplex');
if(duplex && (sender || process.argv.includes('--stdin')))throw Error('Use --duplex only with the local synthetic fixture.');
const stdin=desktop||mic||process.argv.includes('--stdin');
// Vivic logs its usage on close. Reserve stdout for valid wire events.
if(stdin)console.log=console.error;
// The optional duplex fixture produces one long, locally synthesized reply.
// For actual Jira, only the paired browser can see and speak the answer.
let respond=false,reply,replyBytes=0,started=false,stopped=false;
const trace=[];
if(duplex){
  const wav=readFileSync(root+'work/relay-reply.wav');
  assert.equal(wav.readUInt32LE(24),48000);
  const pos=wav.indexOf('data');
  assert.ok(pos>0);
  reply=wav.subarray(pos+8,pos+8+wav.readUInt32LE(pos+4));
}
const silence=createServer((req,res)=>{
  req.resume();
  if(duplex && req.url==='/tts'){
    res.writeHead(200,{'Content-Type':'application/octet-stream'});
    res.end(reply);
    return;
  }
  if(respond){
    respond=false;
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    res.end('data: {"choices":[{"delta":{"content":"The dependency is still open and we need a teammate to verify the release conditions before we can begin the next phase of testing on either platform."}}]}\n\ndata: [DONE]\n\n');
    return;
  }
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.end('data: {"choices":[{"delta":{"content":"[[SILENT]]"}}]}\n\ndata: [DONE]\n\n');
});
const asrThreads=Math.max(1,Math.min(3,availableParallelism()-1));
const asr=spawn('python',['-u','scripts/vivic-asr.py'],
  {cwd:root,stdio:['ignore','pipe','inherit'],windowsHide:true,
    env:{...process.env,RELAY_ASR_THREADS:String(asrThreads)}});
// One notch above normal for the bounded Windows speech worker only. Other
// processes and system settings stay unchanged. Never request realtime.
if(process.platform==='win32' && asr.pid && asrThreads>1){
  try{setPriority(asr.pid,constants.priority.PRIORITY_ABOVE_NORMAL);}
  catch{console.error('Using normal ASR scheduling');}
}
let session;
const keyword=desktop||process.argv.includes('--check-stop')?
  spawn('python',['-u','scripts/stop_score.py',...(desktop?['--guard-resume']:[])],{cwd:root,stdio:['pipe','pipe','inherit'],windowsHide:true}):null;
keyword?.stdin.on('error',()=>console.error('Fast stop offline. Transcript controls remain available.'));
const stop=()=>{desk?.end('Input stopped');capture?.kill();keyword?.kill();session?.close();asr.kill();silence.close();};
process.once('SIGINT',()=>{stop();process.exit(130);});
try{
  const lines=createInterface({input:asr.stdout});
  const ready=await new Promise(resolve=>{
    lines.on('line',line=>{if(line.startsWith('asr ready'))resolve(line.split(' ').at(-1));});
    lines.once('close',()=>resolve(false));
  });
  if(!ready || asr.exitCode!==null)throw Error('Vivic local ASR failed to start');
  silence.listen(0,'127.0.0.1');
  await once(silence,'listening');
  const cfg=loadConfig({LIVE_LLM_PROFILE:'sglang',LIVE_LLM_BASE_URL:'http://127.0.0.1:'+silence.address().port+'/v1',
    LIVE_LLM_MODEL:'relay-silent',LIVE_LLM_PROBE_MODEL:'0',
    // Jira summaries play in the desk, never in the upstream TTS session.
    LIVE_FAST_CONTROLS:'off',LIVE_SPECULATIVE_MODE:'off',
    LOCAL_TTS_URL:'http://127.0.0.1:'+silence.address().port,LOCAL_ASR_URL:ready,LIVE_USAGE_LOG:devNull});
  assert.equal(cfg.asr.provider,'local');
  const start=performance.now(),elapsed=()=>Math.round(performance.now()-start);
  let state,partial=0,sent=0;
  const rows=[],events=[],errors=[],requests=[];
  let finalStart=0,finalEnd=0,stopAt=0;
  const stops=stopEvidence();
  const recovery=manualRecovery();
  let uncertain=null;
  const superseded=()=>finalEnd>0 && finalEnd<stopAt;
  const room=makeRoom(async action=>{
    assert.equal(action,'meetingEvidence');
    if(superseded())return {ok:false};
    requests.push(state.query?.topic);
    const request=++generation;
    if(sender)sender.send(state.query.topic,desktop?clip=>{
      if(request===generation && !desk.ended && elapsed()<replyUntil)desk.notify({clip});
    }:undefined);
    else console.error('Read requested, Jira is disconnected');
    return {ok:false};
  },s=>state=s,()=>{});
  let pendingReply=false,interrupted=false,replyUntil=0;
  let fastStop=false,questionAt=0,generation=0,paused=false;
  const keywordFrames=[];
  if(keyword){
    const detected=(at,kind,from)=>{
      if(!Number.isFinite(at)||desk?.ended||sent/32-at>(kind==='keyword'?300:1800))return;
      if(!stops.record(kind,at,from)){
        if(timing)console.error('Corroborated stop',kind,at,sent/32);
        return;
      }
      if(timing)console.error('Timing',Date.now(),kind,at,sent/32);
      if(!desktop || at<=questionAt)return;
      // A spoken Stop can finish before the preceding question has even
      // reached the desk. Retire older finals without inventing a playback
      // command or cancelling a question that includes this word.
      if(!pendingReply || elapsed()>=replyUntil || fastStop){
        stopAt=Math.max(stopAt,from);
        return;
      }
      // Only yield the floor. Keep the original words for the final transcript.
      generation++;
      stopAt=Math.max(stopAt,at);
      // A partial transcript can already have cancelled this same reply.
      desk.notify({cancel:!interrupted,partial:'Stop detected'});
      fastStop=interrupted=true;
      sender.send('stop');
    };
    createInterface({input:keyword.stdout}).on('line',line=>{
      const hold=/^hold (\d+) (\d+)$/.exec(line);
      if(hold){
        const start=Number(hold[1]),end=Number(hold[2]);
        if(pendingReply && start>=questionAt && end<=sent/32 && end-start===560)
          uncertain={start,end};
        return;
      }
      const at=Number(line);
      if(!Number.isFinite(at))return;
      detected(at,'keyword',keywordStart(at,keywordFrames));
    });
    lines.on('line',line=>{
      const ack=line.match(/^quiet-ack (\d+) (\d+)$/);
      if(ack && desktop && pendingReply && !interrupted && !paused && !fastStop &&
         !guardedAck(uncertain,questionAt,Number(ack[2]),Number(ack[1])) &&
         Number(ack[2])>questionAt && sent/32>=Number(ack[1]) && sent/32-Number(ack[1])<=120 &&
         elapsed()<replyUntil){
        desk.notify({softResume:true,throughMs:Number(ack[1])});
        if(timing)console.error('Provisional acknowledgment',ack[1],sent/32);
      }
      const match=/^overlap-stop (\d+) (\d+)$/.exec(line);
      if(match)detected(Number(match[1]),'overlap',Number(match[2]));
    });
  }
  const voiced=[];
  let consecutive=0,finalSeen=false,local;
  const transport={
    sendBinary(b){
      assert.ok(duplex && started && !stopped,'Unexpected audio after barge-in');
      replyBytes+=b.length;
    },
    close(code,reason){errors.push({code,reason});capture?.kill();desk?.end('Recognition connection closed.');},
    sendJson(e){
      if(desk?.ended)return;
      if(timing && e.action==='input.speech.started')console.error('Timing',Date.now(),'speech',sent/32);
      if(duplex && ['response.audio.started','response.audio.stop','response.interrupted','input.speech.started','input.transcript.done'].includes(e.action)){
        if(e.action==='response.audio.started')started=true;
        if(e.action==='response.audio.stop')stopped=true;
        const item={action:e.action,ms:elapsed(),reason:e.data.reason,replyBytes};
        trace.push(item);console.error(item);
      }
      if(e.action==='error'){errors.push(e.data);capture?.kill();desk?.end('Recognition stopped');}
      if(e.action==='input.transcript.updated'){
        desk?.notify({partial:e.data.text});
        partial++;
        if(duplex)trace.push({ms:elapsed(),partial:e.data.text,replyBytes});
        if(pendingReply && elapsed()<replyUntil && !interrupted && /^(?:wait|stop|hold on|actually|who|what|hey relay)\b/i.test(e.data.text.trim())){
          generation++;
          interrupted=true;
          desk?.notify({cancel:true});
          if(timing)console.error('Timing',Date.now(),'interrupt',sent/32);
          sender?.send('interrupt');
        }
        return;
      }
      if(e.action!=='input.transcript.done')return;
      finalSeen=true;
      assert.notEqual(e.data.source,'text');
      if(elapsed()<replyUntil && likelyReply(e.data.text,state.query?.topic)){
        desk?.notify({partial:'Playback echo ignored',resume:true,throughMs:finalEnd});
        return;
      }
      if(desktop && events.length>=200){desk.end('200 turns reached. Reconnect for a new meeting.');return;}
      if(stdin&&!sender)e={...e,data:{...e.data,turn:'u'+(events.length+1)}};
      events.push(e);
      if(desktop){
        // A late or repeated playback control is never a proposal revision.
        const intent=fastControl?.(e.data.text,{speaking:true,paused:true,runningDelegations:0,autoEndCall:false});
        if(intent==='pause_output'||intent==='resume_output'){
          if(!pendingReply||interrupted||superseded()||elapsed()>=replyUntil){
            desk.notify({text:e.data.text,label:'Playback unchanged'});
            return;
          }
          // Only the browser knows about a local acoustic hold. Ask it to
          // validate this utterance against its actual interrupted source.
          if(intent==='resume_output'&&!paused){
            desk.notify({continueHeld:true,fromMs:finalStart,throughMs:finalEnd,
              text:e.data.text,label:'Resume requested'});
            return;
          }
          paused=intent==='pause_output';
          desk.notify({paused,fromMs:finalStart,throughMs:finalEnd,text:e.data.text,label:paused?'Playback paused':'Resume requested'});
          return;
        }
      }
      if(duplex && !rows.length)respond=true;
      room.accept(e.data.text);
      const row={ms:elapsed(),audioMs:sent/32,partial,text:e.data.text,kind:state.turns[0]?.kind,topic:state.query?.topic};
      // Whisper can finish an earlier question after a later spoken Stop.
      // Preserve its transcript without starting another Jira read or clip.
      if(superseded()){
        if(shouldRevise(row.text,row.kind))sender?.send('revise');
        desk.notify({text:row.text,label:row.kind==='question'?'Question cancelled':row.kind});
        return;
      }
      const audioStop=overlapControl(row.text,row.kind,finalStart,finalEnd,stops.hits);
      const covered=recovery.covers(row,finalStart,finalEnd,questionAt);
      if(covered && desktop && pendingReply && !interrupted && !paused && !fastStop &&
          !audioStop && elapsed()<replyUntil){
        desk.notify({text:row.text,label:row.kind});
        if(timing)console.error('Manual decision preserved',finalStart,finalEnd,sent/32);
        return;
      }
      if(audioStop){
        row.playback='stop';
        e={...e,data:{...e.data,playback:'stop'}};
      }
      const holdAck=desktop && row.kind==='ack' && !fastStop && !audioStop &&
        guardedAck(uncertain,questionAt,finalStart,finalEnd);
      if(desktop){
        if(holdAck){
          if(timing)console.error('Automatic resume withheld',finalStart,finalEnd);
        }else if(row.kind==='ack'&&!fastStop&&!audioStop)desk.notify({resume:true,acknowledgment:true,throughMs:finalEnd});
        else{
          paused=false;
          if(state.query?.index!==state.turns[0]?.index)generation++;
          if(!fastStop&&!interrupted)desk.notify({cancel:true,throughMs:finalEnd});
          else desk.notify({turnEnded:true,throughMs:finalEnd});
        }
      }
      if(row.kind==='control' && !fastStop)sender?.send('stop');
      if(shouldRevise(row.text,row.kind))sender?.send('revise');
      if(state.query?.index===state.turns[0]?.index){replyUntil=elapsed()+15000;questionAt=sent/32;}
      if(row.kind!=='ack')pendingReply=!!row.topic;
      if(fastStop && state.query?.index!==state.turns[0]?.index)pendingReply=false;
      if(audioStop)pendingReply=false;
      const playbackControl=audioStop || (fastStop && ['ack','statement'].includes(row.kind));
      interrupted=fastStop=false;
      rows.push(row);
      if(timing)console.error('Timing',Date.now(),'final',row.kind,row.topic??'-',sent/32);
      if(!stdin)console.error(JSON.stringify(row));
      if(desktop)desk.notify({text:row.text,label:holdAck?'Possible overlap · Check transcript':playbackControl?'Stop detected · Check transcript':
        state.query?.index===state.turns[0]?.index?'Jira · '+row.topic:row.kind});
      if(stdin&&!mic&&!desktop)process.stdout.write(JSON.stringify(e)+'\n');
    }
  };
  session=new RealtimeSession(cfg,transport,stdin?{createAsr(c,provider){
    assert.equal(provider,'local');
    const recognizer=local=new LocalStreamingAsr(c.localUrl);
    recognizer.on('utterance',u=>{
      if(!u.definite)return;
      finalStart=u.startMs;
      finalEnd=u.endMs;
      finalSeen=false;
      // Vivic emits accepted finals synchronously. Restore only a verified
      // local acknowledgment it filtered while the decoder was backlogged.
      queueMicrotask(()=>{
        if(finalSeen||finalEnd!==u.endMs||desk?.ended||!delayedAck(u,sent/32,voiced))return;
        if(timing)console.error('Local ASR delayed acknowledgment',u.endMs);
        transport.sendJson({action:'input.transcript.done',data:{text:u.text,source:'local-asr'}});
      });
    });
    return recognizer;
  }}:{});
  session.onText(JSON.stringify({action:'attach_session',delegation:{type:'client'}}));
  const push=frame=>{
    sent+=frame.length;
    if(stdin && frame.length===640){
      let power=0;
      for(let i=0;i<640;i+=2)power+=frame.readInt16LE(i)**2;
      if(keyword && power>320*32768**2*.0001){
        keywordFrames.push(sent/32);
        if(keywordFrames.length>80)keywordFrames.shift();
      }
      consecutive=power>320*(32768*.036)**2?consecutive+1:0;
      if(consecutive>=3)voiced.push(sent/32);
      while(voiced.length && voiced[0]<sent/32-30000)voiced.shift();
    }
    if(keyword?.stdin.writable)keyword.stdin.write(frame);
    session.onBinary(frame);
  };
  if(stdin){
    if(timing)console.error('Timing',Date.now(),'ready');
    let rest=Buffer.alloc(0);
    if(mic){
      console.error('Microphone active for up to nine minutes. Press Ctrl+C here to stop capture, including after disconnecting Jira.');
      capture=spawn('python',['-u','scripts/vivic-mic.py','--consent'],{cwd:root,stdio:['ignore','pipe','inherit'],windowsHide:true});
    }
    if(desktop){
      const {openDesk}=await import('./vivic-desk.mjs');
      desk=await openDesk(sender,{onAudio:line=>recovery.audio(line)});
    }
    for await(const data of desk?.input??capture?.stdout??process.stdin){
      const b=Buffer.concat([rest,data]);
      let pos=0;
      while(pos+640<=b.length){push(b.subarray(pos,pos+640));pos+=640;}
      rest=b.subarray(pos);
    }
    if(capture){
      const exit=capture.exitCode??(capture.signalCode===null?(await once(capture,'exit'))[0]:null);
      if(exit!==0)throw Error('Microphone capture stopped. Check the device and Jira connection.');
    }
    assert.equal(rest.length%2,0,'Truncated PCM16 sample');
    if(rest.length)push(rest);
  }else{
    const wav=readFileSync(root+'work/relay-continuous/David-hey.wav');
    assert.equal(wav.toString('ascii',36,40),'data');
    assert.equal(wav.readUInt32LE(24),16000);
    assert.equal(wav.readUInt16LE(22),1);
    assert.equal(wav.readUInt16LE(34),16);
    const raw=wav.subarray(44);
    // Give both questions room for a spoken answer in the network demo.
    const pcm=duplex?Buffer.concat([raw.subarray(0,32000*4),Buffer.alloc(32000*2),ack?raw.subarray(32000*8,32000*9.75):Buffer.alloc(0),raw.subarray(32000*4,32000*8),Buffer.alloc(64000)]):sender?Buffer.concat([raw.subarray(0,15*32000),Buffer.alloc(32000*6),
      raw.subarray(15*32000,17*32000),Buffer.alloc(32000*6),raw.subarray(17*32000)]):raw;
    for(let i=0;i<pcm.length;i+=640){
      await sleep(Math.max(0,i/32-elapsed()));
      push(pcm.subarray(i,i+640));
    }
    assert.ok(rows.length>=2 && rows[1].audioMs<pcm.length/32,'Need live turns before EOF');
  }
  for(let i=0;i<55;i++){push(Buffer.alloc(640));await sleep(20);}
  if(local && !mic && !desk?.ended){
    // Wait for a finite replay to drain. Explicit disconnects never wait.
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timed out draining local ASR')),20000);
      lines.on('line',line=>{if(line==='asr drained'){clearTimeout(timer);resolve();}});
      local.finish();
    });
  }else await sleep(1100);
  await sender?.flush();
  assert.deepEqual(errors,[]);
  if(!stdin)assert.ok(partial>0 && events.length>0);
  if(duplex){
    assert.equal(rows.at(-1).kind,'correction');
    assert.ok(started && stopped && replyBytes>0 && replyBytes<reply.length);
    const stopEvent=trace.find(t=>t.action==='response.audio.stop');
    assert.equal(stopEvent.reason,'user_speech');
    assert.ok(stopEvent.ms<rows.at(-1).ms);
    const correctionStart=ack?7750:6000;
    assert.ok(stopEvent.ms>correctionStart,'An acknowledgment must not interrupt the reply');
    const onset=trace.find(t=>t.action==='input.speech.started' && t.ms>correctionStart && t.ms<stopEvent.ms);
    assert.ok(onset.replyBytes>0);
    const metrics={sentMs:replyBytes/96,availableMs:reply.length/96,interruptMs:stopEvent.ms-onset.ms,trace};
    console.error('Duplex',JSON.stringify(metrics));
    mkdirSync(root+'outputs/relay-live/',{recursive:true});
    writeFileSync(root+'outputs/relay-live/'+(ack?'duplex-ack':'duplex')+'.json',JSON.stringify(metrics,null,2)+'\n');
  }else if(!stdin){
    assert.deepEqual(rows.map(r=>r.kind),['statement','correction','ack','question','question','question','ack','control']);
    assert.match(rows[0].text,/both platforms at 25%/i);
    assert.match(rows[1].text,/Android only at 5%/i);
    assert.equal(state.turns.at(-1).replacedBy,2);
    assert.equal(state.query,null);
    assert.deepEqual(requests,['blockers','owner']);
    const wire=events.map(e=>JSON.stringify(e)).join('\n')+'\n';
    assert.equal(readMeeting(wire).length,8);
    const dir=root+'outputs/relay-live/';
    mkdirSync(dir,{recursive:true});
    writeFileSync(dir+'events.jsonl',wire);
    writeFileSync(dir+'timing.json',JSON.stringify({partial,rows},null,2)+'\n');
  }
}finally{stop();}
