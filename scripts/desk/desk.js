const $=id=>document.getElementById(id);
const ws=new WebSocket('ws://'+location.host+'/'+document.querySelector('meta[name=desk]').content);
const bars=Array.from({length:48},()=>$('meter').appendChild(document.createElement('i')));
let ctx,stream,node,closed=false,ready=false,busy=false,muted=false,frames=0,turns=0,lastBeat=Date.now();
let lastForegroundMs=0,weakTail=false;
let ambient=[],ambientSince=null,ambientEnd=0;
let reply,hot=0,strong=0,quiet=0,near=false,paused=false;
let lastUnmute=null,awaitingResume=false;
const clips=new Map();
const continueButton=$('continueReply');
function canContinue(){
  return near && quiet>=40 && quiet<170 && !paused && !muted && !closed &&
    reply?.interruptedLocally && !reply.source && ctx.currentTime-reply.received<=9;
}
function updateContinue(){
  const available=!!canContinue();
  if(continueButton.hidden===!available)return;
  continueButton.disabled=continueButton.hidden=!available;
  // Bind this action to one hold. A delayed click must never start a newer clip.
  const item=reply;
  const act=()=>{
    if(continueButton.onclick!==act || item!==reply || !canContinue())return;
    near=false;hot=strong=0;
    playReply(true);
  };
  continueButton.onclick=available?act:null;
}
function showHold(){
  updateContinue();
  if(muted){
    $('playback').textContent='Jira summary on hold · Microphone muted';
    return;
  }
  $('playback').textContent=paused
    ?'Jira summary paused · Say “Resume” to continue'
    :'Jira summary on hold · Say “Resume” to continue or “Stop” to discard';
}
function report(phase){
  updateContinue();
  $('stopReply').disabled=!reply;
  if(phase==='paused'||phase==='held')showHold();
  else $('playback').textContent='Jira summary · '+(phase==='manual-resume'?'resumed manually':phase);
  if(ws.readyState===1)ws.send('audio '+phase+' '+frames*20);
}
function cancelReply(expired=false){
  if(!reply)return;
  const previous=reply;
  reply=null;
  previous.source?.stop();
  report('cancelled');
  if(expired===true)$('playback').textContent='Jira summary cancelled · Ask again for a fresh answer';
}
// Local playback control only. Invalidate the buffered item before its
// decode finishes so neither a late result nor a soft resume can replay it.
$('stopReply').onclick=()=>cancelReply();
window.addEventListener('keydown',event=>{
  if(event.repeat||event.isComposing||event.defaultPrevented||!reply||closed)return;
  if(event.key==='Enter' && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey){
    if(event.target?.isContentEditable || continueButton.hidden ||
       continueButton.disabled || !canContinue())return;
    event.preventDefault();
    continueButton.click();
    return;
  }
  if(event.key!=='Escape')return;
  event.preventDefault();
  cancelReply();
});
function pauseReply(){
  if(!reply?.source)return;
  const src=reply.source;
  reply.frames.length=0;
  reply.offset+=ctx.currentTime-reply.start;
  reply.interruptedLocally=true;
  reply.heldAt=frames*20;
  reply.source=null;
  src.stop();
  report('paused');
}
function resetForeground(item){
  item.levels=[];
  item.noiseEdges=[];
  item.noisePower=[];
  item.echoFrame=-Infinity;
  item.steady=item.fricatives=0;
}
function playReply(manual=false){
  const item=reply;
  if(!item || !item.buffer || item.source || near || paused || closed)return;
  if(ctx.currentTime-item.received>9){cancelReply(true);return;}
  resetForeground(item);
  const src=item.source=ctx.createBufferSource();
  src.buffer=item.buffer;
  src.connect(ctx.destination);
  src.onended=()=>{
    if(reply===item && item.source===src){reply=null;report('ended');}
    src.disconnect();
  };
  item.start=ctx.currentTime;
  if(!item.reference && item.buffer.getChannelData){
    const pcm=item.buffer.getChannelData(0);
    const ratio=item.buffer.sampleRate/16000;
    item.reference=Float32Array.from({length:Math.floor(pcm.length/ratio)},(_,i)=>pcm[Math.floor(i*ratio)]);
  }
  src.start(0,item.offset);
  report(manual?'manual-resume':item.interruptedLocally?'resumed':'playing');
}
// Extra guard for residual playback after browser AEC. Compare a short
// frame with the last 750 ms of the actual clip. A competing voice must
// still win, so ignore only a strong match. Never discard the ASR input.
function matchesPlayback(pcm,reference,end,history,refine=false){
  const last=Math.min(reference.length-pcm.length,end);
  const first=Math.max(0,end-12000);
  if(first>last)return false;
  // Reuse only delays confirmed earlier in this reply. Refitting gains
  // handles a reflection becoming louder than the direct path.
  if(history?.length>=2){
    const remaining=new Float32Array(pcm);
    const input=remaining.reduce((s,v)=>s+v*v,0);
    // Orthogonalize the delayed frames first. Periodic speech makes
    // successive gain estimates unstable if the copies are correlated.
    const basis=[];
    for(const delay of history.flatMap(d=>refine?[d,d-1,d+1,d-2,d+2,d-3,d+3]:[d,d-1,d+1])){
      const pos=end-delay;
      if(pos<first || pos>last)continue;
      const v=reference.slice(pos,pos+320);
      for(const u of basis){
        let dot=0;
        for(let j=0;j<320;j++)dot+=u[j]*v[j];
        for(let j=0;j<320;j++)v[j]-=dot*u[j];
      }
      let norm=0,dot=0;
      for(let j=0;j<320;j++){norm+=v[j]*v[j];dot+=v[j]*remaining[j];}
      if(norm<1e-8)continue;
      const gain=dot/norm,scale=1/Math.sqrt(norm);
      for(let j=0;j<320;j++){
        remaining[j]-=gain*v[j];
        v[j]*=scale;
      }
      basis.push(v);
    }
    if(remaining.reduce((s,v)=>s+v*v,0)<input*.08)return true;
  }
  // At the hold boundary the single-frame search below already failed.
  // Retry only the fitted delays, never the identical global scan.
  if(refine)return false;
  function remember(positions){
    if(history)for(const pos of positions){
      const delay=end-pos;
      if(!history.includes(delay))history.unshift(delay);
      if(history.length>8)history.pop();
    }
    return true;
  }
  let peak=0,best=first,energy=0;
  for(let j=0;j<320;j+=8)energy+=pcm[j]*pcm[j];
  if(!energy)return false;
  for(let i=first;i<=last;i++){
    const value=pathProjection(pcm,reference,i,8);
    if(value>peak){peak=value;best=i;}
  }
  if(peak<energy*.35)return false;
  let aligned=-1,fit=0,gain=0;
  for(let i=Math.max(first,best-3);i<=Math.min(last,best+3);i++){
    let dot=0,power=0,input=0;
    for(let j=0;j<320;j++){
      const sample=reference[i+j];
      power+=sample*sample;
      dot+=sample*pcm[j];
      input+=pcm[j]*pcm[j];
    }
    if(power>0 && dot*dot>fit*power*input){
      aligned=i;fit=dot*dot/(power*input);gain=dot/power;
    }
  }
  if(fit>.82)return remember([aligned]);
  // The strongest path can be a reflection from an earlier loud syllable.
  // Fit delayed copies on either side of it. Never mute the ASR input.
  if(fit<.50)return false;
  const residual=new Float32Array(320);
  let residualPower=0;
  for(let j=0;j<320;j++){
    residual[j]=pcm[j]-gain*reference[aligned+j];
    residualPower+=residual[j]*residual[j];
  }
  const origin=residualPower;
  const used=[aligned];
  const left=Math.max(first,aligned-3200),right=Math.min(last,aligned+3200);
  for(let path=0;path<2;path++){
    let score=0,position=-1;
    for(let i=left;i<=right;i++){
      if((i>aligned-16 && i<aligned+16) ||
         (path && i>used[1]-16 && i<used[1]+16))continue;
      const value=pathProjection(residual,reference,i,4);
      if(value>score){score=value;position=i;}
    }
    if(position<0)return false;
    used.push(position);
    let dot=0,power=0;
    for(let j=0;j<320;j++){
      const sample=reference[position+j];
      dot+=sample*residual[j];
      power+=sample*sample;
    }
    const explained=dot*dot/power;
    if(explained<.35*residualPower)return false;
    residualPower-=explained;
    if(residualPower<.20*origin)return remember(used);
    for(let j=0;j<320;j++)residual[j]-=dot/power*reference[position+j];
  }
  return false;
}
// Keep the correlation loop independent of the search and path bookkeeping.
// Only the winning position needs an amplitude for the residual update.
function pathProjection(samples,ref,start,stride,amplitude=false){
  let dot=0,power=0;
  for(let j=0;j<samples.length;j+=stride){
    const r=ref[start+j];
    dot+=samples[j]*r;
    power+=r*r;
  }
  return power>0?(amplitude?dot:dot*dot)/power:0;
}
// One voiced frame can match the wrong period of a vowel. At the pause
// boundary, estimate candidate delays across the last 100 ms. Only an
// independent fit on the current frame can suppress the speculative pause.
function estimatePaths(frames,ref,end,history){
  const n=frames.length*320, residual=new Float32Array(n);
  frames.forEach((frame,i)=>residual.set(frame,i*320));
  const lags=[];
  // Track slow drift near previously confirmed paths. A new echo path
  // still gets a separate coarse search across the whole delay range.
  const candidates=history?.flatMap(delay=>{
    const center=end-n+320-delay;
    return Array.from({length:25},(_,j)=>center+j-12);
  });
  for(let path=0;path<4;path++){
    let best=-1,score=0;
    for(const stride of history?[1]:[12,1]){
      const left=stride===12 || history?Math.max(0,end-12000):Math.max(0,best-6);
      const right=Math.min(ref.length-n,end-n,stride===12 || history?end-n:best+6);
      score=0;
      const count=candidates?candidates.length:Math.floor((right-left)/(stride===12?3:1))+1;
      for(let k=0;k<count;k++){
        const i=candidates?candidates[k]:left+k*(stride===12?3:1);
        if(i<left || i>right)continue;
        const delay=end-i-n+320;
        let repeated=false;
        for(let k=0;k<lags.length;k++){
          const distance=lags[k]-delay;
          if(distance>-16 && distance<16){repeated=true;break;}
        }
        if(repeated)continue;
        const value=pathProjection(residual,ref,i,stride);
        if(value>score){score=value;best=i;}
      }
      if(!score)return lags;
    }
    const gain=pathProjection(residual,ref,best,1,true);
    for(let j=0;j<n;j++)residual[j]-=gain*ref[best+j];
    lags.push(end-best-n+320);
  }
  return lags;
}
async function summary(name){
  if(!clips.has(name)||closed)return;
  cancelReply();
  const item=reply={offset:0,received:ctx.currentTime,echoDelays:[],frames:[]};
  $('stopReply').disabled=false;
  item.buffer=await clips.get(name);
  if(item!==reply)return;
  if(!item.buffer){reply=null;report('failed');return;}
  if(near||paused)report('held');else playReply();
}
// Yield the floor before transcription. An acknowledgment can resume the
// untouched suffix. A confirmed takeover permanently discards it.
// A quieter voice may never cross the two-peak gate. Look for a pitched
// interval with a changing envelope. Never promote it to a semantic Stop.
function voicedFrame(pcm){
  // Normalized autocorrelation over one 20 ms frame at 16 kHz.
  for(let d=40;d<=180;d+=2){
    let xy=0,xx=0,yy=0;
    for(let j=d;j<pcm.length;j+=2){
      const x=pcm[j],y=pcm[j-d];
      xy+=x*y;xx+=x*x;yy+=y*y;
    }
    if(xy>0 && xy*xy>.36*xx*yy)return true;
  }
  return false;
}
function softVoice(item,pcm,power,texture,foreground){
  if(!item?.source)return false;
  const levels=item.levels;
  if(item.voiceFrame!==frames-1)levels.length=0;
  item.voiceFrame=frames;
  if(!foreground || !(texture>.01 && texture<.55)){
    levels.length=0;
    return false;
  }
  levels.push({power,texture,pitched:voicedFrame(pcm)});
  if(levels.length>5)levels.shift();
  if(levels.length<5)return false;
  let low=Infinity,high=0,smooth=Infinity,rough=0,pitched=0;
  // Steady broadband noise can change apparent pitch and RMS while
  // its high-frequency energy remains almost constant.
  let minEdge=Infinity,rising=false;
  for(const v of levels){
    const edge=v.texture*v.power;
    if(edge>=9*minEdge)rising=true;
    minEdge=Math.min(minEdge,edge);
    low=Math.min(low,v.power);high=Math.max(high,v.power);
    smooth=Math.min(smooth,v.texture);rough=Math.max(rough,v.texture);
    if(v.pitched)pitched++;
  }
  return pitched>=2 && rising && high>=900**2 && high>=low*2 && rough>=smooth*1.4;
}
// A steady broadband floor can exceed both the peak and consonant
// thresholds. Compare first differences across the frame and over time.
// This affects speculative holds only. The recognizer receives every frame.
function steadyNoise(item,pcm,power,edge){
  if(!item?.source || near)return false;
  // Speech over hiss can raise the total energy without changing
  // the high-frequency floor. Keep the onset eligible in that case.
  const powers=item.noisePower;
  powers.push(power);
  if(powers.length>15)powers.shift();
  const history=item.noiseEdges;
  if(power<=pcm.length*380**2){
    history.length=0;
    return false;
  }
  history.push(edge);
  if(history.length>5)history.shift();
  // With only two frames, even a modest envelope change can be an onset.
  const spread=history.length===2?1.8:3;
  if(history.length<2 || Math.max(...history)>spread*Math.min(...history) ||
     edge<power*.08 || edge>power*3 || frames-item.echoFrame<=2)return false;
  if(powers.length===15){
    let base=0,active=0;
    for(let i=0;i<10;i++){
      base+=powers[i];
      if(powers[i]>pcm.length*380**2)active++;
    }
    if(active>=9 && power>base/10*1.8)return false;
  }
  let first=0,lag=0;
  for(let i=1;i<pcm.length;i++){
    const d=pcm[i]-pcm[i-1];
    if(i<160)first+=d*d;
    if(i>1)lag+=d*(pcm[i-1]-pcm[i-2]);
  }
  if(first<edge*.28 || first>edge*.72 || lag < -edge*.65 || lag > edge*.10)return false;
  return !voicedFrame(pcm);
}
function detect(data){
  const pcm=new Int16Array(data);
  let power=0;
  for(const x of pcm)power+=x*x;
  const loud=power/pcm.length>380**2;
  let edge=0;
  for(let j=1;j<pcm.length;j++)edge+=(pcm[j]-pcm[j-1])**2;
  // An unvoiced consonant can end before the usual five-frame hold.
  // Require high-frequency energy on consecutive foreground frames.
  const fricative=power/pcm.length>950**2 && edge>power*.55;
  let echo=false;
  if(reply?.source && reply.reference){
    const end=Math.round((reply.offset+ctx.currentTime-reply.start)*16000);
    reply.frames.push(pcm);
    if(reply.frames.length>5)reply.frames.shift();
    echo=loud && matchesPlayback(pcm,reply.reference,end,reply.echoDelays);
    if(!echo && loud && (hot===4 || (hot>=1 && fricative && reply.fricatives)) && reply.frames.length===5){
      let paths=reply.echoDelays.length?estimatePaths(reply.frames,reply.reference,end,reply.echoDelays):[];
      if(!paths.length || !matchesPlayback(pcm,reply.reference,end,paths,true)){
        paths=estimatePaths(reply.frames,reply.reference,end);
        if(paths.length && !matchesPlayback(pcm,reply.reference,end,paths,true))paths=[];
      }
      if(paths.length){
        reply.echoDelays=paths;
        echo=true;
      }
    }
  }
  if(echo)reply.echoFrame=frames;
  const stationary=steadyNoise(reply,pcm,power,edge);
  if(loud && !echo){hot++;quiet=0;}
  else{quiet++;hot=Math.max(0,hot-2);}
  // Require foreground peaks for speculative pauses. Soft speech still reaches ASR.
  if(reply)reply.fricatives=fricative && !echo && !stationary?(reply.fricatives||0)+1:0;
  const peak=!echo && !stationary && (power/pcm.length>2200**2 || fricative);
  // Learn only from consecutive low-level frames before a speaker takes
  // the floor. Never adapt the baseline to their speech or to playback.
  if(!loud||echo)ambient=[];
  else{
    const level=power/pcm.length,texture=edge/power;
    if(!near && !strong){
      if(frames-ambientEnd>6)ambient=[];
      if(level<=950**2 && texture>0){
        if(frames!==ambientEnd+1)ambient=[];
        ambient.push([level,texture]);
        ambientEnd=frames;
        if(ambient.length>6)ambient.shift();
      }
    }
    let matches=false;
    if(near && ambient.length===6 && level<=950**2){
      const base=ambient.reduce((v,x)=>v+x[0],0)/6;
      const shape=ambient.reduce((v,x)=>v+x[1],0)/6;
      matches=level>=base/2 && level<=base*2 && texture>=shape/4 && texture<=shape*4;
    }
    if(matches)ambientSince??=frames*20-20;
    else ambientSince=null;
  }
  if(!near && strong<2 && softVoice(reply,pcm,power/pcm.length,edge/power,loud && !echo)){
    strong=2;
  }else if(peak)strong++;
  if(reply)reply.steady=stationary?(reply.steady||0)+1:0;
  if(quiet>=4 || reply?.steady>=4)strong=0;
  // The recognizer and desk count the same 20 ms input frames. Remember
  // new foreground speech even if the source is already temporarily held.
  if(loud && !echo && hot>=2 && strong>=2){
    weakTail=!peak && lastForegroundMs===frames*20-20;
    lastForegroundMs=frames*20;
  }
  if(!near && (hot>=5 || (hot>=2 && reply?.fricatives>=2)) && strong>=2){
    near=true;
    pauseReply();
  }
  if(near && quiet>=170){near=false;if(!paused)cancelReply(true);}
  if(quiet===40 || !continueButton.hidden)updateContinue();
}
function buttons(){
  $('start').disabled=!ready||busy||!$('consent').checked;
  $('file').disabled=!ready||busy;
  $('end').disabled=closed;
}
function stop(reason){
  if(closed)return;
  closed=true;ready=false;
  cancelReply();
  clearInterval(watch);
  stream?.getTracks().forEach(t=>t.stop());
  node?.disconnect();
  ctx?.close();
  if(ws.readyState===1)ws.send('end');
  ws.close();
  $('title').textContent='Session ended';
  $('hint').textContent=reason;
  $('status').textContent='Disconnected';
  $('mute').hidden=true;
  $('setup').hidden=true;
  $('partial').textContent='';
  $('effects').textContent='Audio input off';
  buttons();
}
const watch=setInterval(()=>{if(Date.now()-lastBeat>17000)stop('Jira stopped responding. Pair again.');},1000);
ws.onclose=()=>stop('Local sender disconnected.');
ws.onmessage=({data})=>{
  const event=JSON.parse(data);
  if(event.ended){stop(event.ended);return;}
  const current=!near || (Number.isFinite(event.throughMs) &&
    event.throughMs>=lastForegroundMs && event.throughMs<=frames*20);
  // Cancel the old answer even if a later speaker has already taken the
  // floor. Only a final covering that speech may release the next answer.
  if(event.cancel||event.turnEnded){
    paused=awaitingResume=false;
    if(current){near=false;hot=strong=quiet=0;}
  }
  if(event.cancel)cancelReply();
  // The sender has no mute state. If its explicit resume crossed mute,
  // it now considers playback active and sends the next Resume as continueHeld.
  const fresh=!muted && (lastUnmute===null || (Number.isFinite(event.fromMs) &&
    event.fromMs>=lastUnmute && event.fromMs<event.throughMs && event.throughMs<=frames*20));
  // The foreground clock advances before the longer speculative hold.
  // A timed command must also cover those first two to four frames.
  const coversSpeech=current && (!Number.isFinite(event.throughMs) ||
    (event.throughMs>=lastForegroundMs && event.throughMs<=frames*20));
  const timed=Number.isFinite(event.fromMs) && event.fromMs>=0 &&
    Number.isFinite(event.throughMs) && event.fromMs<event.throughMs;
  if(event.continueHeld && paused && awaitingResume && timed && fresh && coversSpeech && quiet>=6){
    event.continueHeld=false;
    event.paused=false;
  }
  if(event.continueHeld){
    const ok=near && !paused && !muted && !closed && current && quiet>=6 &&
      reply?.interruptedLocally && !reply.source && ctx.currentTime-reply.received<=9 &&
      Number.isFinite(event.fromMs) && event.fromMs>=reply.heldAt && event.fromMs<event.throughMs;
    if(ok){
      near=false;hot=strong=0;
      playReply();
    }else event.label='Playback unchanged';
  }
  // A newer voice can overtake a decoded Resume just as mute can.
  // Preserve explicit Pause until the sender supplies a fresh command.
  if(event.paused===false && (!fresh || (paused && !coversSpeech))){
    awaitingResume=paused;
    event.label='Playback unchanged';
  }else if(typeof event.paused==='boolean'){
    awaitingResume=false;
    paused=event.paused;
    if(paused){
      if(reply?.source)pauseReply();
      else if(reply)showHold();
    }
    if(current){
      near=false;hot=strong=0;
      if(!paused)playReply();
    }else if(!paused && reply && !reply.source)showHold();
  }
  // VAD ends on a sample boundary, while the desk records a frame end.
  // Allow a single low-energy trailing frame after a settled final only.
  const settledTail=weakTail && quiet>=6 && Number.isFinite(event.throughMs) &&
    event.throughMs>=lastForegroundMs-20 && event.throughMs<lastForegroundMs;
  // The same background must already have returned before the transcript
  // ended. Never release a provisional result or speech still in progress.
  const settledBackground=ambientSince!==null && quiet>=6 && Number.isFinite(event.throughMs) &&
    event.throughMs>=ambientSince+120 && event.throughMs<lastForegroundMs;
  const listening=!muted && (!reply?.unmutedAt || event.throughMs>reply.unmutedAt);
  // A short acknowledgment can be decoded late. Only use its audio
  // coverage: a long turn labelled Yes may have masked a second speaker.
  // A separate quiet-ack signal already checks the audio for overlap.
  const longAck=event.acknowledgment && reply?.interruptedLocally &&
    event.throughMs-reply.heldAt>1000;
  if(event.resume && !longAck && !paused && listening && (current||settledTail||settledBackground)){near=false;hot=strong=0;playReply();}
  // A provisional acknowledgment can only release a speculative pause.
  // Keep explicit Pause, a newer foreground voice and a cancelled source intact.
  if(event.softResume && listening && current && near && quiet>=6 && !paused && reply && !reply.source){
    near=false;hot=strong=0;playReply();
  }
  if(event.clip)void summary(event.clip);
  if(!continueButton.hidden)updateContinue();
  if(event.ready){
    lastBeat=Date.now();
    if(!ready){ready=true;$('status').textContent='Jira connected';buttons();}
  }
  if(event.partial && !muted)$('partial').textContent=event.partial;
  if(event.text){
    $('partial').textContent='';
    const row=document.createElement('li');
    const meta=document.createElement('small');
    meta.textContent='#'+(++turns)+' · '+event.label;
    const list=$('turns');
    row.append(meta,document.createTextNode(event.text));
    list.prepend(row);
    if(list.children.length>50)list.lastChild.remove();
    $('count').textContent=turns+' turns';
  }
};
function frame({data}){
  if(closed||ws.readyState!==1)return;
  if(ws.bufferedAmount>32000){stop('Audio fell behind. Reconnect to continue.');return;}
  ws.send(muted?new ArrayBuffer(640):data);
  frames++;
  if(!muted)detect(data);
  // Muting stops foreground detection. A held clip can still age out.
  // Never cut off an answer that is already playing.
  if(reply && !reply.source && ctx.currentTime-reply.received>9)cancelReply(true);
  if(frames%5)return;
  const secs=Math.floor(frames/50);
  $('clock').textContent=[Math.floor(secs/60),secs%60].map(n=>String(n).padStart(2,'0')).join(':');
  const bar=bars.shift();bars.push(bar);$('meter').append(bar);
  const peak=muted?0:new Int16Array(data).reduce((n,x)=>Math.max(n,Math.abs(x)),0);
  bar.style.height=Math.min(72,4+peak/250)+'px';
}
async function begin(file){
  if(closed||busy||!ready||(!file&&!$('consent').checked))return;
  busy=file?'replay':'mic';buttons();$('play').hidden=true;
  $('title').textContent=file?'Preparing audio…':'Waiting for permission…';
  try{
    // File fixtures already at the recognizer rate should not be upsampled
    // to the speaker clock then filtered and resampled a second time.
    ctx=file?new AudioContext({sampleRate:16000}):new AudioContext();
    await ctx.resume();
    for(const name of ['app','person','vacant','clear','blocked','status']){
      if(typeof fetch==='function')clips.set(name,fetch('/audio/'+name+'.mp3')
        .then(r=>r.arrayBuffer()).then(b=>ctx.decodeAudioData(b)).catch(()=>null));
    }
    await ctx.audioWorklet.addModule('/mic.js');
    if(closed)return;
    let source;
    if(file){
      if(file.size>32*1024*1024)throw Error('Choose an audio file under 32 MB.');
      source=ctx.createBufferSource();
      source.buffer=await ctx.decodeAudioData(await file.arrayBuffer());
      $('effects').textContent='Audio replay · Microphone off';
      source.onended=()=>setTimeout(()=>stop('Replay completed.'),4500);
    }else{
      stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:{exact:true},noiseSuppression:true,autoGainControl:true}});
      if(closed){stream.getTracks().forEach(t=>t.stop());return;}
      const track=stream.getAudioTracks()[0];
      const settings=track.getSettings();
      if(settings.echoCancellation!==true)throw Error('Cannot confirm echo cancellation. Try another audio device.');
      $('effects').textContent='Echo cancellation on · Noise suppression '+(settings.noiseSuppression?'on':'unconfirmed');
      track.onended=()=>stop('Microphone disconnected.');
      source=ctx.createMediaStreamSource(stream);
      $('mute').hidden=false;$('mute').disabled=false;
    }
    if(closed)return;
    node=new AudioWorkletNode(ctx,'mic');
    node.port.onmessage=frame;
    source.connect(node);
    node.connect(ctx.destination); // worklet produces silence, never monitors the microphone
    if(file)source.start();
    $('title').textContent=file?'Replaying audio':'Listening';
    $('start').hidden=$('setup').hidden=$('file').hidden=true;
    $('hint').textContent='Only commands go to Jira. End session stops local input.';
  }catch(e){stop(e.message);}
}
$('consent').onchange=()=>{
  if(busy==='mic'&&!$('consent').checked)stop('Microphone consent withdrawn.');
  else buttons();
};
$('start').onclick=()=>begin();
$('file').onclick=()=>$('audio').click();
$('audio').onchange=()=>{
  const f=$('audio').files[0];
  $('play').hidden=!f;
  if(f)$('hint').textContent=f.name+' · Replay sends commands to the paired Jira issue. The microphone stays off.';
};
$('play').onclick=()=>{const f=$('audio').files[0];if(f)void begin(f);};
$('mute').onclick=()=>{
  muted=!muted;
  if(!muted)lastUnmute=frames*20;
  if(muted){
    hot=strong=quiet=0;
    if(reply){reply.frames.length=0;resetForeground(reply);}
  }else if(reply && !reply.source){
    reply.unmutedAt=frames*20;
    reply.heldAt=frames*20;
  }
  stream.getAudioTracks()[0].enabled=!muted;
  $('title').textContent=muted?'Muted':'Listening';
  $('mute').textContent=muted?'Unmute':'Mute';
  if(reply && !reply.source)showHold();
  $('partial').textContent='';
};
$('end').onclick=()=>stop('Stopped on this device.');
window.addEventListener('pagehide',()=>stop('Window closed.'));
