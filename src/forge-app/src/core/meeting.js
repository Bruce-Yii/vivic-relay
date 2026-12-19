import { bargeIn, isBackchannel, normalize } from '../vivic/turn.js';

export function shouldRevise(text,kind){
  return kind==='correction'||(kind==='statement' &&
    /%|\b(?:release|rollout|deploy|android|ios|cancel|pause|percent|ship|revert|rollback|launch)\b/i.test(text));
}
// A playback marker is only meaningful on the short response patterns
// the audio worker can flag. Keep release changes and questions intact.
export function isOverlapReply(text,kind){
  if(!['ack','statement'].includes(kind))return false;
  if(shouldRevise(text,kind)||/[?？]/u.test(text))return false;
  return /^(?:[a-z]+[, ]+)?(?:yes|yeah)[.!]?$/iu.test(text.trim());
}

// Overlapping voices can yield a single "Yes, stop." Keep the entire
// utterance anchored so "Yes, stop the rollout" stays a proposal.
const isControl=text=>/^(?:(?:(?:yes|yeah|okay|ok)[,.!]?\s+)?(?:stop|pause|quiet|stop reading)|stop[,.!]?\s+(?:yes|yeah)|(?:(?:嗯+|好的?|对)[\s，。！,.!]*)?(?:停|停一下|别念了|暂停)(?:[\s，。！,.!]*(?:嗯+|好的?))?)[.!。！]*$/iu.test(text);

// A floor change, a question and a proposal are different decisions. In particular,
// "okay" is neither a permission grant nor a revision of the release plan.
export function classifyTurn(text, playback = '') {
  // Only strip explicit speaker labels for classification, never for publication.
  const spoken = text.replace(/^(?!correction:|wait:|actually:|更正：)[\p{L}.'-]{1,24}[:：]\s+/iu, '');
  if(isControl(spoken))return {kind:'control',interrupt:!!playback};
  const words = normalize(spoken);
  const backchannel = isBackchannel(spoken) ||
    (!/[?？]\s*$/u.test(spoken) && /^(?:行吧|对啊|谢谢|没问题|iagree|thanks|thankyou)$/iu.test(words)) ||
    /^(?:嗯+|哦+)?(?:那还挺好的|那挺好的|还挺好的|知道了|可以|好吧|那就好|听起来不错|明白了|gotit|sounds(?:good|great)|thatssensible|okaygreat|uhhuh)$/iu.test(words);
  if (backchannel || /^(?:(?:yes|yeah|okay|ok|right|sure|嗯|好|好的|对)+(?:(?:that)?sounds(?:good|great|fine)(?:tome)?|thatmakessense|ithinkthatsfine|好像还行|那还挺好的)?|thatsoundsgoodtome|thatmakessense)$/iu.test(words)) return {kind:'ack', interrupt:false};
  const interrupt = !!playback && bargeIn(text, playback, true) === 'interrupt';
  if (/[?？]\s*$/.test(text) || /^(?:who|what|when|where|why|how|which|can we|should we)\b|(?:哪条|为什么|怎么办|吗|么)[。！]?$/iu.test(spoken)) {
    return {kind:'question', interrupt};
  }
  // ASR can merge a listener's acknowledgment and the next speaker's
  // correction. Ignore the preface only for classification, never for posting.
  const revision = spoken.replace(/^(?:(?:okay|ok|yeah|yes|right|i agree,? but)\b[\s,.!，。！]+|(?:嗯+|好的?|行吧|对啊?|没问题)[\s,.!，。！]*)+/iu, '');
  const halt = /^(?:(?:pause|cancel|stop|hold|halt)(?: the| this)? (?:rollout|release|deployment|launch)|(?:停止|取消|暂停|暂缓)(?:本次|这次)?(?:发布|上线|部署|灰度|推送))(?:[.!。！\s]*$|[,，。！!]\s*)/iu;
  if (halt.test(revision) || /^(?:wait\b|hold on\b|actually\b|correction\b|instead\b|等等|等一下|不对|改成|更正|先别|不是)/iu.test(revision)) {
    return {kind:'correction', interrupt};
  }
  return {kind:'statement', interrupt};
}

export function meetingStream() {
  const byTurn = new Map();
  let highest = 0, session = null;
  function ingest(event, playback = '') {
    if (!event || typeof event !== 'object') throw Error('Expected a VIVIC event.');
    const wire = typeof event.action === 'string';
    const action = wire ? event.action : event.a;
    if (typeof action !== 'string') throw Error('Expected a VIVIC action.');
    if (action !== 'input.transcript.done') return null;
    const data = wire ? event.data : event;
    const id = wire ? 'wire' : 'log:' + (event.s || '');
    if (session !== null && id !== session) throw Error('Use one meeting at a time.');
    session = id;
    const match = /^u([1-9]\d{0,8})$/.exec(data?.turn);
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!match || !text) throw Error('A final transcript needs text and a turn ID such as u1.');
    const index = Number(match[1]);
    const meta = classifyTurn(text,playback);
    const overlap=data.playback==='stop' && isOverlapReply(text,meta.kind);
    if (byTurn.has(index)) {
      if (byTurn.get(index).text !== text || byTurn.get(index).overlap !== overlap) throw Error('Conflicting copies of the same turn. Check the transcript.');
      return null;
    }
    if (byTurn.size >= 200) throw Error('Use a shorter excerpt of up to 200 turns.');
    byTurn.set(index,{text,overlap});
    const late = index < highest;
    highest = Math.max(highest,index);
    if(overlap)return {index,text,kind:'control',interrupt:!!playback,late,invalidates:false};
    return {index,text,...meta,late, invalidates:!late && ['statement','correction'].includes(meta.kind)};
  }
  return {ingest};
}

// Accept a single session as native wire events, JSONL trace rows or one utterance
// per line. Never offer machine output or raw JSON as a publishable suggestion.
export function readMeeting(source) {
  if (source.length > 12000) throw Error('Use a shorter excerpt of up to 12,000 characters.');
  const lines = source.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const encoded = lines.some(line=>line.startsWith('{'));
  const stream = meetingStream(), turns = [];
  for (const [i,line] of lines.entries()) {
    let event;
    if (encoded) {
      try { event = JSON.parse(line); }
      catch { throw Error('Use one complete VIVIC JSON event per line. Check line '+(i+1)+'.'); }
    } else {
      const text = line;
      event = {action:'input.transcript.done',data:{turn:'u'+(i+1),text}};
    }
    const turn = stream.ingest(event);
    if (turn) turns.push(turn);
  }
  turns.sort((a,b)=>b.index-a.index);
  const latest=turns.find(t=>!t.late && t.kind==='correction');
  return turns.map(t=>latest && t.index<latest.index && ['statement','correction'].includes(t.kind)
    ? {...t,replacedBy:latest.index} : t);
}

// Keep the raw turns separate. Only an explicit two-turn choice may send
// both sentences, in spoken order, for the same review and receipt.
const stopCondition=/(?:\b(?:stop|pause|halt|roll back|rollback)\s+(?:(?:if|when|once)\b|at\s+\d)|(?:如果|若|一旦|错误率|失败率|出错率).*(?:停|暂停|回滚))/iu;
const rollout=/(?:\b(?:android|ios|release|rollout|roll out|deploy|launch|ship|platforms?)\b|安卓|发布|灰度|上线|推送)/iu;
const hasScope=text=>rollout.test(text) && /\d\s*(?:[%％]|percent\b)/iu.test(text);
const exclusive=/(?:\bonly\b|只发|只推|仅|只上|只灰度|只发布)/iu;
const limitPrefix=/^(?:(?:wait|actually|correction|instead)\b|更正|等一下|改成|不对)[\s,.:，。：!！]*/iu;
export function reviewChoices(turns){
  const choices=new Map();
  let prior;
  const scopes=new Set();
  for(const t of [...turns].reverse()){
    if(t.late)continue;
    if(t.replacedBy){prior=null;continue;}
    if(!t.invalidates)continue;
    let choice=t;
    const body=t.text.replace(limitPrefix,'');
    const limitOnly=body.search(stopCondition)===0;
    if(!limitOnly && hasScope(body)){
      // Narrowing a rollout does not supersede unrelated meeting notes.
      if(exclusive.test(body)){
        for(const id of scopes){
          const paired=choices.get(id)?.includedIn;
          choices.set(id,{superseded:t.index});
          if(paired)choices.set(paired,{superseded:t.index});
        }
        scopes.clear();
      }
      scopes.add(t.index);
    }
    if(limitOnly && t.kind==='correction'){
      choices.set(t.index,{conflict:true});
      prior=t;
      continue;
    }
    if(prior && limitOnly){
      const earlier=choices.get(prior.index);
      const scope=hasScope(prior.text);
      if(earlier.conflict || earlier.scopeIndex || (scope && stopCondition.test(prior.text))){
        // Never choose which limit wins, even if a preview was open.
        choice={conflict:true};
        choices.set(prior.index,choice);
        if(earlier.scopeIndex)choices.set(earlier.scopeIndex,choice);
      }else if(scope){
        choices.set(prior.index,{includedIn:t.index});
        choice={...t,scopeIndex:prior.index,text:prior.text+' '+t.text};
      }
    }
    choices.set(t.index,choice);
    prior=t;
  }
  return choices;
}
