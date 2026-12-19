import { meetingStream,readMeeting } from '../core/meeting.js';
import { reviewGate, planText } from '../core/relay.js';
import { normalize } from '../vivic/turn.js';
import { intent } from './dialogue.js';

// A receiver can consult Jira before deciding. Once a proposal has been
// spoken, even a later question cannot turn the room back into a receiver.
export function canReadLatest(state) {
  return !state.example && !state.receipt &&
    state.turns.every(t=>!t.invalidates && ['question','ack','control'].includes(t.kind));
}

// Keep the raw turns separate. Only an explicit two-turn choice may send
// both sentences, in spoken order, for the same review and receipt.
const stopCondition=/(?:\b(?:stop|pause|halt|roll back|rollback)\s+(?:(?:if|when|once)\b|at\s+\d)|(?:如果|若|一旦|错误率|失败率|出错率).*(?:停|暂停|回滚))/iu;
const rollout=/(?:\b(?:android|ios|release|rollout|roll out|deploy|launch|ship|platforms?)\b|安卓|发布|灰度|上线|推送)/iu;
export function reviewChoices(turns){
  const choices=new Map();
  let prior;
  for(const t of [...turns].reverse()){
    if(t.replacedBy || t.late){prior=null;continue;}
    if(!t.invalidates)continue;
    let choice=t;
    if(prior && t.text.search(stopCondition)===0){
      const earlier=choices.get(prior.index);
      const scope=rollout.test(prior.text) && /\d\s*(?:[%％]|percent\b)/iu.test(prior.text);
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

// The transcript stays in this window. Only the explicitly selected proposal goes
// to the resolver. Currentness depends on the turn sequence, not string equality.
export function makeRoom(invoke, render, interrupt, now=Date.now) {
  let stream = meetingStream(), seq = 0, deskChanges = 0;
  const guard = reviewGate();
  const superseded=new Set();
  let receiverVersion=null,revisionAt=null;
  // Only retain the identity of an in-flight read, never an actionable
  // receipt in the rendered state. A follow-up restarts that same check.
  let pendingReceipt=null;
  let state;
  function set(patch) {
    // Never retain a withdrawal-only token past the corresponding review.
    if ('handoff' in patch && !('retirement' in patch)) patch.retirement=null;
    state = {...state,...patch};
    if((!state.refreshing && !state.reading) || patch.receiptTurn===null)pendingReceipt=null;
    render(state);
  }
  function reset() {
    if (state?.posting) return;
    guard.invalidate();
    superseded.clear();
    receiverVersion=null;
    revisionAt=null;
    stream = meetingStream();
    seq = 0;
    interrupt();
    set({example:0, turns:[], selected:null, checked:null, checking:false, posting:false, receipt:null, receiptTurn:null, error:'', notice:'',
      evidence:null,sourceId:null, refreshing:false, observedAt:null, sourceError:'',query:null,followUntil:0,
      handoff:null,reading:false,accepting:false,withdrawing:false});
  }
  // A foreground review supersedes any older read. Passive reads never receive
  // meeting text, and never create or authorize a comment preview.
  function refresh(anchor=null) {
    if (state.posting || state.checking || state.refreshing) return;
    if (state.reading) {
      const lookup=pendingReceipt;
      if(!lookup?.lookup)return;
      guard.invalidate();
      set({reading:false});
      return checkHandoff(null,lookup.reviewPosted,true);
    }
    // A teammate can accept in Forge storage without changing the Jira issue.
    // Re-read the displayed receipt, pin its version and retire the old button.
    const pinned=anchor?.pinned ?? state.handoff;
    const retirement=anchor?.retirement || state.retirement;
    const priorSource=state.sourceId;
    const reviewReceipt=!!(pinned || retirement);
    const sequence=seq;
    pendingReceipt=reviewReceipt?{pinned,retirement}:null;
    set({refreshing:true,sourceError:'',handoff:null});
    return guard.run(()=>invoke(reviewReceipt?'readHandoff':'meetingEvidence',{}),result=>{
      const ok=result?.ok && result.sourceId && result.evidence;
      const visible=(ok || reviewReceipt) && result?.sourceId && result.evidence;
      const patch={refreshing:false,evidence:visible?result.evidence:null,observedAt:visible?Date.now():null,
        sourceError:visible?'':'Jira evidence unavailable. Refresh to try again.'};
      if (state.query && (!ok || state.sourceId!==result.sourceId)) interrupt();
      patch.sourceId=visible?result.sourceId:null;
      if(reviewReceipt && !state.turns.some(t=>t.index>sequence && t.invalidates)){
        // Looking at the original Jira comment can trigger a tab refresh.
        // Never reuse an old action or silently switch to a newer receipt.
        const fresh=result?.retirement;
        if(retirement && visible && !result.ok && result.kind==='recheck' &&
           fresh?.stale && fresh.canWithdraw && fresh.version===retirement.version &&
           fresh.commentId===retirement.commentId && result.sourceId===priorSource){
          patch.retirement=fresh;
        }else if(pinned && ok && pinned.version===result.version && result.sourceId===pinned.sourceId &&
           result.plan===pinned.plan && result.commentId===pinned.commentId){
          patch.handoff={...result,canAccept:!!result.canAccept && !result.acceptedAt};
        }else{
          patch.notice='Handoff needs a fresh check. '+(result?.kind==='recheck'?result.message:'Check the latest Jira comment and permissions.');
        }
      }
      if (state.checked && (!ok || state.checked.sourceId!==result.sourceId)) {
        interrupt();
        patch.checked=null;
        patch.notice=ok?'Jira changed. Check the proposal again before posting.':'Preview withdrawn until Jira can be verified.';
      }
      set(patch);
    });
  }
  function accept(text, playback='') {
    const value = text.trim();
    if (!value || (playback && normalize(playback)===normalize(value))) return;
    // A pending acceptance is a write even though it shares the read UI.
    // A new turn must never invalidate its completion handler or release its lock.
    if (state.turns.length >= 200) {
      interrupt();
      if(!state.accepting){guard.invalidate();set({reading:false});}
      set({checked:null,selected:null,query:null,checking:false,refreshing:false,error:'This room has reached 200 turns. Clear the session before continuing.'});
      return;
    }
    const t = stream.ingest({action:'input.transcript.done',data:{text:value,turn:'u'+(++seq)}}, playback);
    const topic=intent(value,now()<state.followUntil);
    const continuing=pendingReceipt;
    if(state.reading && !state.accepting && (topic || t.invalidates)){
      guard.invalidate();
      set({reading:false});
    }
    if(topic){
      interrupt();
      if(!state.accepting && (state.checking||state.refreshing)){
        guard.invalidate();
        set({checking:false,refreshing:false,checked:state.checking?null:state.checked});
      }
      const query={topic,index:t.index,zh:/\p{Script=Han}/u.test(value)};
      if(state.posting){
        set({turns:[{...t,kind:'question',invalidates:false},...state.turns],
          query,followUntil:now()+30000,evidence:null,refreshing:true});
        return;
      }
      set({turns:[{...t,kind:'question',invalidates:false},...state.turns],query,followUntil:now()+30000});
      if(continuing?.lookup)return checkHandoff(null,continuing.reviewPosted,true);
      return refresh(continuing);
    }
    if(t.kind==='control'){
      interrupt();
      set({turns:[{...t,kind:'control',invalidates:false},...state.turns],query:null,followUntil:0});
      return;
    }
    // Keep the original wording available for comparison, but don't let a
    // click on an earlier proposal silently undo an explicit correction.
    const previous = t.kind==='correction' ? state.turns.map(old=>
      old.invalidates && !old.replacedBy ? {...old,replacedBy:t.index} : old
    ) : state.turns;
    const patch = {turns:[t,...previous]};
    if(t.kind!=='ack')Object.assign(patch,{query:null,followUntil:0});
    if(t.invalidates){patch.handoff=null;patch.receiptTurn=null;}
    if(t.invalidates && state.accepting){
      patch.notice='The earlier acceptance is still pending. Review the new statement separately.';
    }
    if (t.interrupt) interrupt();
    if (t.invalidates && state.selected) {
      if (state.checking) guard.invalidate();
      interrupt();
      Object.assign(patch,{selected:null, checked:null, checking:false, error:'',
        notice:'A newer statement arrived. Choose the current proposal to recheck Jira.'});
    }
    set(patch);
  }
  // Import a single finished VIVIC excerpt in chronological order. Never
  // replay historical tool calls, speaker output or voice control commands.
  function importEvents(jsonl){
    if(state.posting || state.turns.length)throw Error('Clear this session before importing another meeting.');
    if(!jsonl.trimStart().startsWith('{'))throw Error('Choose a VIVIC JSONL transcript.');
    const turns=readMeeting(jsonl).reverse();
    if(!turns.length)throw Error('No completed speaker turns found.');
    const imported=turns.map(t=>{
      const control=t.kind==='control';
      const question=intent(t.text,true);
      return {...t,kind:control?'control':question?'question':t.kind,
        invalidates:!control&&!question&&t.invalidates};
    });
    seq=turns.at(-1).index;
    if(seq>999999799) {seq=0;throw Error('Turn numbers exceed the supported range.');}
    if(state.reading || state.refreshing)guard.invalidate();
    set({handoff:null,reading:false,refreshing:false,turns:imported.reverse(),notice:'Imported '+imported.length+' completed turns. Select the current proposal to check it.'});
  }
  // Reuse the live review path, including invalidation of late Jira responses.
  // An example cannot become a writable meeting without resetting the room.
  function tryRelease(){
    if(state.posting || state.reading || state.handoff || state.retirement || state.example>=2 ||
        (!state.example && state.turns.length) || state.turns.length>=200)return;
    const step=state.example+1;
    set({example:step});
    accept(step===1?'Release both Android and iOS to 25%.':'Wait, Android only at 5%. Keep iOS on hold.');
    return select(state.turns[0].index);
  }
  function select(index,scopeIndex) {
    const turn=reviewChoices(state.turns).get(index);
    if (state.posting || !turn?.invalidates || turn.scopeIndex!==scopeIndex || turn.text.length>400) return;
    interrupt();
    set({selected:turn,checked:null,checking:true,refreshing:false,sourceError:'',notice:'',error:'',query:null,followUntil:0,handoff:null,reading:false});
    return guard.run(()=>invoke('reviewRelay',{plan:turn.text}),result=>{
      if (!result?.ok || !result.review || !result.revision) {
        set({checking:false,evidence:null,observedAt:null,error:result?.message || 'Jira did not return a review. Choose the proposal again.'});
      } else {
        const {plan,lines,...evidence}=result.review;
        set({checking:false,checked:result,evidence,sourceId:result.sourceId,observedAt:Date.now()});
      }
    });
  }
  function deskRevision(at){
    deskChanges++;
    if(Number.isSafeInteger(at) && at>0)revisionAt=Math.max(revisionAt??0,at);
    if(receiverVersion)superseded.add(receiverVersion);
    // Only a revision signal crosses the pairing. The replacement wording
    // stays on the desk until someone restates it in this room.
    const turns=state.turns.map(t=>t.invalidates && !t.replacedBy ? {...t,replacedBy:'desk'} : t);
    if(state.posting){
      set({turns,receiptTurn:null,notice:'Vivic Live reported a change during submission. Verify the result in Jira.'});
      return;
    }
    guard.invalidate();
    interrupt();
    set({turns,receiptTurn:null,selected:null,checked:null,checking:false,refreshing:false,reading:false,
      query:null,followUntil:0,handoff:null,error:'',
      notice:'Proposal changed in Vivic Live. Restate the current plan before reviewing.'});
  }
  function unfinished(){
    if(state.posting)return;
    guard.invalidate();
    interrupt();
    set({checked:null,checking:false,refreshing:false,reading:false,query:null,followUntil:0,
      handoff:null,error:'',notice:'Listening stopped mid-turn. Restate the missing words and recheck before confirming.'});
  }
  async function post(expected) {
    if (state.example || !expected || state.checked!==expected || state.posting || state.refreshing) return;
    // A late transcript may supersede the selected turn while Jira is writing.
    // Keep the receipt tied to what the user actually confirmed.
    const submitted=state.selected;
    let indexed=false;
    set({posting:true,checked:null,error:''});
    try {
      const result = await invoke('postRelay',{plan:submitted.text,revision:expected.revision});
      if (!result?.ok || !result.commentId) {
        if(result?.message){set({error:result.message});return;}
        throw new Error();
      }
      indexed=result.indexed===true;
      const revised=state.turns.some(t=>t.index===submitted.index && t.replacedBy==='desk');
      set({receipt:result.commentId,receiptTurn:state.selected===submitted && !revised && result.indexed!==false?submitted.index:null,selected:null,notice:state.selected!==submitted?
        'Jira recorded turn '+submitted.index+' before the change. Check the comment and review the new proposal separately.':revised?
        'Comment posted during a change in Vivic Live. Check Jira and restate the corrected plan.':result.indexed===false?
        'Comment posted. Handoff tracking unavailable. Check Jira before taking action.':
        'Proposal recorded. Check the handoff for acceptance.'});
    } catch {
      set({error:'No confirmed write. Check Jira comments for an existing post, then review the latest issue.'});
    } finally {
      const queued=state.refreshing && state.query;
      set({posting:false,refreshing:false});
      if(queued)void refresh();
    }
    // Release the write lock before this interruptible read. A question
    // queued during posting takes precedence over automatic receipt lookup.
    if(indexed && state.receiptTurn===submitted.index && !state.refreshing && !state.query){
      await checkHandoff(null,true);
    }
  }
  reset();
  function checkHandoff(expected=null,reviewPosted=false,keepQuery=false){
    if(state.example || state.posting || state.reading || state.refreshing || state.checking || state.selected)return;
    const writing=expected!==null;
    if(!canReadLatest(state) && (writing || (!state.receiptTurn && !(reviewPosted && state.receipt))))return;
    const pinned=state.receipt;
    const posted=state.receiptTurn && reviewChoices(state.turns).get(state.receiptTurn);
    const before=deskChanges;
    if(writing && (!expected.canAccept || expected!==state.handoff))return;
    interrupt();
    const confirming=reviewPosted && !!posted;
    pendingReceipt=writing?null:{lookup:true,reviewPosted};
    set({handoff:null,reading:true,accepting:writing,posting:writing,
      ...(keepQuery?{evidence:null}:{query:null,followUntil:0}),error:'',
      notice:confirming?'Comment posted. Checking handoff status…':''});
    return guard.run(()=>writing?invoke('acceptHandoff',{version:expected.version}):invoke('readHandoff',{}),result=>{
      const valid=result?.ok && result.version && result.plan && result.sourceId &&
        (!pinned || result.commentId===pinned) &&
        (!state.receiptTurn || (posted && result.plan===planText(posted.text))) &&
        (!reviewPosted || result.canWithdraw) &&
        (!writing || (result.acceptedAt && result.version===expected.version));
      // A pending acceptance may already have committed for the earlier plan.
      // Keep the write locked until it settles, then retire the stale receipt.
      const localRevision=writing && !canReadLatest(state);
      const queued=writing && state.refreshing && state.query;
      if(writing && (before!==deskChanges || localRevision)){
        set({handoff:null,reading:false,accepting:false,posting:false,refreshing:false,
          evidence:null,observedAt:null,sourceId:null,sourceError:'',
          notice:(valid?'Acceptance recorded for the earlier proposal.':'Acceptance unconfirmed. Check Jira before retrying.')+
            (before!==deskChanges?' Vivic Live reported a change. Restate and review the new plan.':
              ' Review the newer statement separately.')});
        if(queued)void refresh();
        return;
      }
      // The initial read can have been in flight when the desk changed.
      // A missing timestamp cannot prove that a receiver's plan is newer.
      const older=revisionAt!==null && (!Number.isSafeInteger(result?.submittedAt) ||
        result.submittedAt<=revisionAt);
      if(!writing && valid && !pinned && !result.canWithdraw && (older || superseded.has(result.version))){
        set({handoff:null,reading:false,evidence:null,observedAt:null,sourceId:null,
          notice:'The plan changed in Vivic Live. Restate it or check for a new Jira proposal.'});
        return;
      }
      // The author must still be able to withdraw a posted comment.
      if(valid && !pinned)receiverVersion=result.canWithdraw?null:result.version;
      const verified=result?.evidence && result.sourceId;
      const old=!writing && result?.kind==='recheck' && result.retirement;
      const retire=old?.stale && old.canWithdraw && old.version && old.commentId &&
        (!pinned || old.commentId===pinned)?old:null;
      set({handoff:valid?result:null,retirement:retire,reading:false,accepting:false,posting:false,refreshing:false,
        evidence:verified?result.evidence:null,observedAt:verified?Date.now():null,sourceId:verified?result.sourceId:null,
        sourceError:'',notice:valid?'':result?.kind==='recheck'?result.message:
          confirming?'Comment posted. Could not verify this handoff. Check the Jira comment before posting again.':pinned?'This comment is no longer the latest verified handoff. Check Jira before continuing.':writing?'Acceptance unconfirmed. Check the latest handoff before retrying.':
          'No current handoff verified. Check the latest Jira comment and permissions.'});
    });
  }
  async function withdraw(expected){
    if(!expected?.canWithdraw || (expected!==state.handoff && expected!==state.retirement) || state.example ||
       state.posting || state.reading || state.refreshing || state.selected)return;
    interrupt();
    guard.invalidate();
    set({posting:true,withdrawing:true,handoff:null,notice:'',error:''});
    let confirmed=false;
    try{
      const result=await invoke('withdrawHandoff',{version:expected.version});
      confirmed=result?.ok && result.withdrawn && result.version===expected.version &&
        result.commentId===expected.commentId;
    }catch{/* An interrupted response must not cause a second write. */}
    const queued=state.refreshing && state.query;
    set({posting:false,withdrawing:false,refreshing:false,
      notice:confirmed?'Handoff withdrawn for comment '+expected.commentId+'. Jira history is unchanged. Review a new proposal.':
        'Withdrawal unconfirmed. Check the latest handoff before continuing.'});
    if(queued)void refresh();
  }
  return { accept,select,post,reset,tryRelease,refresh:()=>refresh(),importEvents,checkHandoff,withdraw,unfinished,deskRevision };
}
