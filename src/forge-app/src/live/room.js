import { meetingStream,readMeeting } from '../core/meeting.js';
import { reviewGate } from '../core/relay.js';
import { normalize } from '../vivic/turn.js';
import { intent } from './dialogue.js';
// Overlapping voices can yield a single "Yes, stop." Keep the entire
// utterance anchored so "Yes, stop the rollout" stays a proposal.
const isControl=text=>/^(?:(?:(?:yes|yeah|okay|ok)[,.!]?\s+)?(?:stop|pause|quiet|stop reading)|stop[,.!]?\s+(?:yes|yeah)|(?:(?:嗯+|好的?|对)[\s，。！,.!]*)?(?:停|停一下|别念了|暂停)(?:[\s，。！,.!]*(?:嗯+|好的?))?)[.!。！]*$/iu.test(text);

// The transcript stays in this window. Only a deliberately selected turn is sent
// to the resolver. Currentness depends on the turn sequence, not string equality.
export function makeRoom(invoke, render, interrupt, now=Date.now) {
  let stream = meetingStream(), seq = 0;
  const guard = reviewGate();
  let state;
  function set(patch) { state = {...state,...patch}; render(state); }
  function reset() {
    if (state?.posting) return;
    guard.invalidate();
    stream = meetingStream();
    seq = 0;
    interrupt();
    set({turns:[], selected:null, checked:null, checking:false, posting:false, receipt:null, error:'', notice:'',
      evidence:null,sourceId:null, refreshing:false, observedAt:null, sourceError:'',query:null,followUntil:0,
      handoff:null,reading:false,accepting:false});
  }
  // A foreground review supersedes any older read. Passive reads never receive
  // meeting text, and never create or authorize a comment preview.
  function refresh() {
    if (state.posting || state.checking || state.refreshing || state.reading) return;
    set({refreshing:true,sourceError:''});
    return guard.run(()=>invoke('meetingEvidence',{}),result=>{
      const ok=result?.ok && result.sourceId && result.evidence;
      const patch={refreshing:false,evidence:ok?result.evidence:null,observedAt:ok?Date.now():null,
        sourceError:ok?'':'Jira evidence unavailable. Refresh to try again.'};
      if (state.query && (!ok || state.sourceId!==result.sourceId)) interrupt();
      patch.sourceId=ok?result.sourceId:null;
      if(state.handoff && patch.sourceId!==state.handoff.sourceId){
        patch.handoff=null;
        patch.notice='Handoff needs a fresh check.';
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
    if (state.posting || !value || (playback && normalize(playback)===normalize(value))) return;
    if(state.reading){guard.invalidate();set({reading:false});}
    if (state.turns.length >= 200) {
      interrupt();guard.invalidate();
      set({checked:null,selected:null,query:null,checking:false,refreshing:false,error:'This room has reached 200 turns. Clear the session before continuing.'});
      return;
    }
    const t = stream.ingest({action:'input.transcript.done',data:{text:value,turn:'u'+(++seq)}}, playback);
    const topic=intent(value,now()<state.followUntil);
    if(topic){
      interrupt();
      if(state.checking||state.refreshing){
        guard.invalidate();
        set({checking:false,refreshing:false,checked:state.checking?null:state.checked});
      }
      const query={topic,index:t.index,zh:/\p{Script=Han}/u.test(value)};
      set({turns:[{...t,kind:'question',invalidates:false},...state.turns],query,followUntil:now()+30000});
      return refresh();
    }
    if(isControl(value)){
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
    if(t.invalidates)patch.handoff=null;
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
    const lastCorrection=turns.filter(t=>t.kind==='correction').at(-1);
    const imported=turns.map(t=>{
      const control=isControl(t.text);
      const question=intent(t.text,true);
      return {...t,kind:control?'control':question?'question':t.kind,
        invalidates:!control&&!question&&t.invalidates,
        replacedBy:['statement','correction'].includes(t.kind) && t.index<lastCorrection?.index?lastCorrection.index:undefined};
    });
    seq=turns.at(-1).index;
    if(seq>999999799) {seq=0;throw Error('Turn numbers exceed the supported range.');}
    if(state.reading)guard.invalidate();
    set({handoff:null,reading:false,turns:imported.reverse(),notice:'Imported '+imported.length+' completed turns. Select the current proposal to check it.'});
  }
  function select(index) {
    const turn = state.turns.find(t=>t.index===index);
    if (state.posting || !turn?.invalidates || turn.replacedBy || turn.text.length>400) return;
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
  function unfinished(){
    if(state.posting)return;
    guard.invalidate();
    interrupt();
    set({checked:null,checking:false,refreshing:false,reading:false,query:null,followUntil:0,
      handoff:null,error:'',notice:'Listening stopped mid-turn. Restate the missing words and recheck before confirming.'});
  }
  async function post(expected) {
    if (!expected || state.checked!==expected || state.posting || state.refreshing) return;
    set({posting:true,checked:null,error:''});
    try {
      const result = await invoke('postRelay',{plan:state.selected.text,revision:expected.revision});
      if (!result?.ok || !result.commentId) {
        if(result?.message){set({error:result.message});return;}
        throw new Error();
      }
      set({receipt:result.commentId,selected:null,notice:result.indexed===false?
        'Comment posted. Handoff tracking unavailable. Check Jira before taking action.':
        'Proposal recorded. The owner has not confirmed acceptance.'});
    } catch {
      set({error:'No confirmed write. Check Jira comments for an existing post, then review the latest issue.'});
    } finally { set({posting:false}); }
  }
  reset();
  function checkHandoff(expected=null){
    if(state.posting || state.reading || state.refreshing || state.checking || state.selected)return;
    const writing=expected!==null;
    if(writing && (!expected.canAccept || expected!==state.handoff))return;
    interrupt();
    set({handoff:null,reading:true,accepting:writing,posting:writing,query:null,followUntil:0,error:'',notice:''});
    return guard.run(()=>writing?invoke('acceptHandoff',{version:expected.version}):invoke('readHandoff',{}),result=>{
      const valid=result?.ok && result.version && result.plan && result.sourceId &&
        (!writing || (result.acceptedAt && result.version===expected.version));
      const verified=result?.evidence && result.sourceId;
      set({handoff:valid?result:null,reading:false,accepting:false,posting:false,
        evidence:verified?result.evidence:null,observedAt:verified?Date.now():null,sourceId:verified?result.sourceId:null,
        sourceError:'',notice:valid?'':writing?'Acceptance unconfirmed. Check the latest handoff before retrying.':
          result?.kind==='recheck'?result.message:'No current handoff verified. Check the latest Jira comment and permissions.'});
    });
  }
  return { accept,select,post,reset,refresh,importEvents,checkHandoff,unfinished };
}
