// Match upstream's three consecutive 20 ms speech frames, but locate them
// within the actual ASR span instead of the time the decoder finished.
export function delayedAck(u,nowMs,voiced){
  return u.definite && /^(?:yes|yeah|okay|ok)[.!]?$/iu.test(u.text.trim()) &&
    nowMs-u.endMs>=1500 && u.startMs>=0 && u.endMs>u.startMs &&
    voiced.some(t=>t>=u.startMs+60 && t<=u.endMs);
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
