const $=id=>document.getElementById(id);
const ws=new WebSocket('ws://'+location.host+'/'+document.querySelector('meta[name=desk]').content);
const bars=Array.from({length:48},()=>$('meter').appendChild(document.createElement('i')));
let ctx,stream,node,closed=false,ready=false,busy=false,muted=false,frames=0,turns=0,lastBeat=Date.now();
let reply,hot=0,strong=0,quiet=0,near=false,paused=false;
const clips=new Map();
function report(phase){
  $('playback').textContent='Jira summary · '+phase;
  if(ws.readyState===1)ws.send('audio '+phase+' '+frames*20);
}
function cancelReply(){
  if(!reply)return;
  const previous=reply;
  reply=null;
  previous.source?.stop();
  report('cancelled');
}
function pauseReply(){
  if(!reply?.source)return;
  const src=reply.source;
  reply.offset+=ctx.currentTime-reply.start;
  reply.source=null;
  src.stop();
  report('paused');
}
function playReply(){
  const item=reply;
  if(!item || !item.buffer || item.source || near || paused || closed)return;
  if(ctx.currentTime-item.received>9){cancelReply();return;}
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
  report(item.offset?'resumed':'playing');
}
// Extra guard for residual playback after browser AEC. Compare a short
// frame with the last 750 ms of the actual clip. A competing voice must
// still win, so ignore only a strong match. Never discard the ASR input.
function matchesPlayback(pcm,reference,end){
  const last=Math.min(reference.length-pcm.length,end);
  const first=Math.max(0,end-12000);
  if(first>last)return false;
  let peak=0,best=first,energy=0;
  for(let j=0;j<320;j+=8)energy+=pcm[j]*pcm[j];
  if(!energy)return false;
  for(let i=first;i<=last;i++){
    let dot=0,power=0;
    for(let j=0;j<320;j+=8){
      const sample=reference[i+j];
      power+=sample*sample;
      dot+=sample*pcm[j];
    }
    if(power>0 && dot*dot>peak*power){peak=dot*dot/power;best=i;}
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
    if(dot*dot>.82*power*input)return true;
    if(power>0 && dot*dot>fit*power*input){
      aligned=i;fit=dot*dot/(power*input);gain=dot/power;
    }
  }
  // A wall reflection can spoil the single-path match. Only veto the
  // local pause if another delayed copy explains the residual as well.
  if(fit<.50)return false;
  const residual=new Float32Array(320);
  let residualPower=0;
  for(let j=0;j<320;j++){
    residual[j]=pcm[j]-gain*reference[aligned+j];
    residualPower+=residual[j]*residual[j];
  }
  for(let lag=16;lag<=Math.min(768,aligned);lag++){
    let dot=0,power=0;
    for(let j=0;j<320;j++){
      const sample=reference[aligned-lag+j];
      power+=sample*sample;
      dot+=sample*residual[j];
    }
    if(dot*dot>.80*power*residualPower)return true;
  }
  return false;
}
async function summary(name){
  if(!clips.has(name)||closed)return;
  cancelReply();
  const item=reply={offset:0,received:ctx.currentTime};
  item.buffer=await clips.get(name);
  if(item!==reply)return;
  if(!item.buffer){reply=null;report('failed');return;}
  if(near||paused)report('held');else playReply();
}
// Yield the floor before transcription. An acknowledgment can resume the
// untouched suffix. A confirmed takeover permanently discards it.
function detect(data){
  const pcm=new Int16Array(data);
  let power=0;
  for(const x of pcm)power+=x*x;
  const loud=power/pcm.length>380**2;
  const echo=loud && reply?.source && reply.reference && matchesPlayback(pcm,reply.reference,
    Math.round((reply.offset+ctx.currentTime-reply.start)*16000));
  if(loud && !echo){hot++;quiet=0;}
  else{quiet++;hot=Math.max(0,hot-2);}
  // Require foreground peaks for speculative pauses. Soft speech still reaches ASR.
  let edge=0;
  for(let j=1;j<pcm.length;j++)edge+=(pcm[j]-pcm[j-1])**2;
  if(!echo && (power/pcm.length>2200**2 ||
    (power/pcm.length>950**2 && edge>power*.55)))strong++;
  if(quiet>=4)strong=0;
  if(!near && hot>=5 && strong>=2){
    near=true;
    pauseReply();
  }
  if(near && quiet>=170){near=false;if(!paused)cancelReply();}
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
  // A partial may cancel the source before the speaker finishes the question.
  // Release that turn's gate without cancelling a second time.
  if(event.cancel||event.turnEnded){paused=near=false;hot=strong=quiet=0;}
  if(event.cancel)cancelReply();
  if(typeof event.paused==='boolean'){
    paused=event.paused;near=false;hot=strong=0;
    if(paused)pauseReply();else playReply();
  }
  if(event.resume){near=false;hot=strong=0;playReply();}
  // A provisional acknowledgment can only release a speculative pause.
  // Keep explicit Pause, a newer foreground voice and a cancelled source intact.
  if(event.softResume && near && quiet>=6 && !paused && reply && !reply.source){
    near=false;hot=strong=0;playReply();
  }
  if(event.clip)void summary(event.clip);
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
  stream.getAudioTracks()[0].enabled=!muted;
  $('title').textContent=muted?'Muted':'Listening';
  $('mute').textContent=muted?'Resume':'Mute';
  $('partial').textContent='';
};
$('end').onclick=()=>stop('Stopped on this device.');
window.addEventListener('pagehide',()=>stop('Window closed.'));
