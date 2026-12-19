import {normalize, looksLikeSelfEcho, bargeIn} from '../vivic/turn.js';
import {classifyTurn} from '../core/meeting.js';

// Adapted from Vivic Live src/session.ts onUtterance. Partials can stop
// playback, but cannot authorize a proposal or commit transcript text.
export function duringPlayback(text, recent, final) {
  if (!recent || !normalize(text)) return 'keep';
  const decision=bargeIn(text,recent,final);
  const kind=classifyTurn(text).kind;
  if(kind==='ack')return 'keep';
  if(normalize(text)===normalize(recent))return 'echo';
  if(intent(text,true))return 'stop';
  if(kind==='correction' || /^(?:stop\b|pause\b|停|别念)/iu.test(text))return 'stop';
  if(looksLikeSelfEcho(text,recent) && decision!=='interrupt'){
    // Similar wording with a different issue number or percentage is
    // not a safe match, even when most of the bigrams are identical.
    const numbers=recent.match(/\d+(?:\.\d+)?/g) || [];
    if((text.match(/\d+(?:\.\d+)?/g)||[]).some(n=>!numbers.includes(n)))return 'stop';
    return 'echo';
  }
  if(!final && kind!=='question' && ['嗯那还挺好的','那还挺好的','soundsgood','soundsgreat','okaygreat','gotit','没问题','iagree','thanks','thankyou'].some(x=>x.startsWith(normalize(text))))return 'keep';
  return decision==='interrupt'?'stop':'keep';
}

// Deliberately narrow. Never treat an arbitrary question between people as
// something the assistant was asked to answer.
export function intent(text, followUp) {
  const directed=/^(?:hey\s+)?(?:relay\b|vivic\b|小维|助手)[,，:：\s]*/iu;
  if(!directed.test(text) && !followUp)return null;
  const words=normalize(text.replace(directed,''));
  if(/^(?:whatisblocking(?:us|it|this|therelease)?|whatsblocking(?:us|it|this|therelease)?|anyblockers|check(?:the)?blockers|which(?:one|issue|ticket)|还有什么阻塞|有什么阻塞|卡在哪(?:里)?|哪(?:一)?(?:张|条|个)(?:工单)?|查一下阻塞项)$/u.test(words))return 'blockers';
  if(/^(?:whoowns(?:it|this|thisissue)|whoisassigned|whostheowner|谁负责|负责人是谁|那谁负责|指派给谁了)$/u.test(words))return 'owner';
  if(/^(?:whats(?:the|its)status|whatis(?:the|its)status|status|什么状态|现在什么状态|进度如何)$/u.test(words))return 'status';
  return null;
}

export function answer(evidence,topic,zh,handoff=null,sourceId=null){
  const {key,pending,assignee,status}=evidence;
  if(topic==='owner' && evidence.appAssignee)return zh?
    key+' 指派给了应用账号 '+assignee+'。请先指定接手人，再复核交接。':
    key+' is assigned to an application account, '+assignee+'. Assign a person and review the new version.';
  if(topic==='owner' && assignee && assignee!=='Unassigned' && handoff?.ok && handoff.version &&
     sourceId && handoff.sourceId===sourceId && handoff.assignee===assignee && handoff.commentId && handoff.acceptedAt){
    return zh?key+' 的 '+assignee+' 已接手评论 '+handoff.commentId+' 中的方案。发布仍需另行批准。':
      key+' is assigned to '+assignee+'. '+assignee+' accepted the proposal in comment '+handoff.commentId+'. Release approval is separate.';
  }
  if(topic==='owner')return assignee==='Unassigned'?
    (zh?key+' 尚未指派负责人。':key+' is unassigned.'):
    (zh?key+' 指派给了 '+assignee+'，仍需本人确认接手。':key+' is assigned to '+assignee+'. Acceptance is unconfirmed.');
  if(topic==='status')return key+' · '+status;
  if(!pending.length)return zh?'看不到未解决的阻塞关联。仍需确认发布条件。':'No open blocking links visible. Release approval is still unconfirmed.';
  const first=pending[0];
  return (zh?'阻塞工单为 ':'Blocked by ')+first.key+' · '+(first.status||'Unknown')+
    (pending.length>1?(zh?'，另有 '+(pending.length-1)+' 项。':', plus '+(pending.length-1)+' more.'):'');
}
