// Match upstream's three consecutive 20 ms speech frames, but locate them
// within the actual ASR span instead of the time the decoder finished.
export function delayedAck(u,nowMs,voiced){
  return u.definite && /^(?:yes|yeah|okay|ok)[.!]?$/iu.test(u.text.trim()) &&
    u.startMs>=0 && u.endMs>u.startMs &&
    voiced.some(t=>t>=u.startMs+60 && t<=u.endMs && nowMs-t>=1500);
}

// No Jira fields cross into this process. Recognize only the short English
// forms that Relay itself can read, while a spoken reply is plausible.
export function likelyReply(text,topic){
  const s=text.toLowerCase().trim().replace(/[.,!?:;·-]+/gu,' ').replace(/\s+/g,' ').trim();
  if(!topic||/\b(?:wait|stop|actually|instead|correction|hold on|relay|why|what|who|but|cancel|only|change|rollout|percent)\b|[%?]/iu.test(text))return false;
  if(topic==='blockers' && /^(?:there are open blocking links(?: check the issue and its status on screen)?|check the issue and its status on screen)$/.test(s))return true;
  if(topic==='owner' && /^(?:this issue is (?:assigned to an application account|unassigned) |there is an assignee )?(?:assign a person and review the new version before handing off|choose a person to take ownership|check the name on screen(?: acceptance is still unconfirmed)?|acceptance is still unconfirmed)$/.test(s))return true;
  if(topic==='blockers')return /^(?:blocked by .{1,60}|no (?:open|unresolved) blocking links visible(?: release approval is still unconfirmed)?|release approval is still unconfirmed)$/.test(s);
  if(topic==='owner')return /^(?:.{1,38} is unassigned|.{1,38} is assigned to .{1,80}|acceptance is unconfirmed|assign a person and review the new version)$/.test(s);
  return false;
}

export function shouldRevise(text,kind){
  return kind==='correction'||(kind==='statement' &&
    /%|\b(?:release|rollout|deploy|android|ios|cancel|pause|percent|ship|revert|rollback|launch)\b/i.test(text));
}
// A late ordinary statement can refer to the very hold the operator
// already resolved. Keep its transcript, without undoing that local choice.
// The input clock is shared by the desk and ASR. Never infer an action.
export function manualRecovery(){
  let held,decision;
  return {
    audio(line){
      const [,phase,value]=line.split(' ');
      const at=Number(value);
      decision=phase==='manual-resume' && Number.isFinite(held) &&
        at>=held+800 && at-held<=9000 ? {held,at}:undefined;
      held=phase==='paused'?at:undefined;
    },
    // A subsecond one-word fragment in a held clip is not permission
    // to play. Leave the same short manual decision window open.
    covers(row,start,end,questionAt){
      const undecided=Number.isFinite(held) && end-start<=600 &&
        /^\p{L}+[,.!]*$/u.test(row.text.trim());
      const last=decision || (undecided?{held,at:end}:null);
      decision=undefined;
      return !!last && row.kind==='statement' && !shouldRevise(row.text,row.kind) &&
        !/\b(?:wait|stop|hold|resume|continue|actually|change|instead|correction|relay|who|why|what|no|never|enough|quiet|silence|abort|end|skip|mute)\b|[?？]/iu.test(row.text) &&
        Number.isFinite(start) && Number.isFinite(end) && start>=questionAt &&
        last.held>=questionAt && end>start && end>=last.held && end<=last.at;
    }
  };
}

// Bind a detector hit to this utterance, never to whichever final arrives
// next. Keep the transcript and the playback decision separate.
export function overlapControl(text,kind,start,end,hits){
  if(!['ack','statement'].includes(kind)||end<=start||end-start>1750)return false;
  if(!hits.some(at=>at>start && at<=end))return false;
  if(shouldRevise(text,kind)||/[?？]/u.test(text))return false;
  return /^(?:[a-z]+[, ]+)?(?:yes|yeah)[.!]?$/iu.test(text.trim());
}

// Recover the voiced segment feeding the keyword model (800 ms PCM).
// A gap of three quiet 20 ms frames separates turns. Ignore newer frames
// when the keyword worker is behind the input stream.
export function keywordStart(at,frames){
  let start;
  for(let i=frames.length-1;i>=0;i--){
    const t=frames[i];
    if(t>at+10)continue;
    // stop_score checks energy over the trailing 300 ms. A decision may
    // arrive in silence, after the last voiced frame in that window.
    if(t<=at-800||(start===undefined?t<=at-300:start-t>=60))break;
    start=t-20;
  }
  return Math.max(0,start??at);
}

// Deduplicate only across the two acoustic detectors, inside the same
// observed speech interval. A new utterance needs no fixed cooldown.
export function stopEvidence(){
  const hits=[],starts=[],spans=[];
  return {hits,record(kind,at,start){
    if(kind==='keyword'){
      const from=Number.isFinite(start)&&start<=at?start:at;
      hits.push(at);
      starts.push(from);
      if(hits.length>32){hits.shift();starts.shift();}
      return !spans.some(([left,right])=>at>=left&&from<=right);
    }
    if(!Number.isFinite(start)||start<0||start>at)return false;
    spans.push([start,at]);
    if(spans.length>32)spans.shift();
    return !hits.some((t,i)=>t>=start&&starts[i]<=at);
  }};
}

// Uncertain audio is never a playback command. It only prevents an automatic
// acknowledgment release for the same short utterance and current question.
export function guardedAck(span,questionAt,start,end){
  if(!span || ![span.start,span.end,questionAt,start,end].every(Number.isFinite))return false;
  return span.start>=questionAt && span.end-span.start===560 &&
    start>=0 && start<end && start<=span.end && end>=span.start &&
    end<=span.start+1600;
}
