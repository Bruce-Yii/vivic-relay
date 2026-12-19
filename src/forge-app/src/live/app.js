import {liveLink} from './link.js';
import {makeRoom,canReadLatest,reviewChoices} from './room.js';
import {localVoice,speechBlocked} from './voice.js';
import {answer} from './dialogue.js';

// A cold Forge connection can still finish after the help message appears.
// Let the original request finish and never start a second read on a timer.
export async function waitForJira(load, ui){
  const hint=setTimeout(()=>{
    ui('startupHelp').textContent='Still waiting for Jira. You can keep waiting, retry, or open More actions → VIVIC Relay meeting on an issue.';
    ui('retry').hidden=false;
  },8000);
  try{return await load();}
  finally{
    clearTimeout(hint);
    ui('retry').hidden=true;
    ui('startupHelp').textContent='Your meeting starts after the work item is confirmed.';
  }
}

export function meetingRequest(invoke,name,data){
  // A timed-out write could still commit. Keep both write paths locked
  // until their real response arrives and never retry them automatically.
  if(!['meetingEvidence','readHandoff','reviewRelay','createdIssueKey','meetingChoices'].includes(name))return invoke(name,data);
  let timer;
  const pending=invoke(name,data);
  const timeout=new Promise(resolve=>{
    timer=setTimeout(()=>resolve({ok:false,message:'Jira took too long. Check the proposal again.'}),15000);
  });
  return Promise.race([pending,timeout]).finally(()=>clearTimeout(timer));
}

function node(parent,tag,text,cls='') {
  const el = document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  parent.append(el);
  return el;
}

export function projectPicker($, project, result, choose, createIssue, resolveCreated, verifyKey){
  let generation=0;
  $('chooser').hidden=false;
  $('recent').hidden=true;
  $('directKey').placeholder=project+'-1';
  const inProject=value=>typeof value==='string' && value.startsWith(project+'-') &&
    /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(value);
  let selectedKey='';
  const select=value=>{
    selectedKey=value;
    generation++;
    $('lookupHelp').textContent='';
    $('directKey').value='';
    $('issues').value=value;
    choose(value);
  };
  // Direct lookup and creation work while the project list is loading.
  // A late list must not replace a verified key or a pending draft.
  function showItems(response){
    const items=response?.ok && Array.isArray(response.issues)?response.issues:null;
    const menu=$('issues');
    for(const item of items||[]){
      if(!inProject(item?.key) || Array.from(menu.options).some(o=>o.value===item.key))continue;
      node(menu,'option',item.key+' · '+item.summary).value=item.key;
    }
    if(selectedKey)return;
    $('recent').hidden=!items?.length;
    $('startupTitle').textContent=items?.length?'Choose a work item to begin':
      items?'No visible open work items':'Recent work items unavailable';
    $('startupHelp').textContent=items?.length?
      'Switching work items clears the current meeting.':
      'Enter a key from '+project+(createIssue?' or create a work item in Jira.':'.')+' Jira checks your permissions.';
    $('retry').hidden=items!==null;
  }
  if(typeof result?.then==='function'){
    $('startupTitle').textContent='Loading work items…';
    $('startupHelp').textContent='Open a work item by key or try the example now.';
    result.then(showItems,()=>showItems(null));
  }else showItems(result);
  $('issues').onchange=()=>{
    const menu=$('issues');
    // Only a real change of work item may clear the meeting.
    if(menu.disabled || !inProject(menu.value) || menu.value===selectedKey){
      menu.value=selectedKey;
      return;
    }
    select(menu.value);
  };
  $('lookup').onsubmit=async event=>{
    event.preventDefault();
    const request=++generation;
    if($('issues').disabled)return;
    const next=$('directKey').value.trim().toUpperCase();
    if(!inProject(next)){
      $('lookupHelp').textContent='Use a key from this project, such as '+project+'-1.';
      return;
    }
    // Never clear a room or hide Create based on key syntax alone.
    if(verifyKey && next!==selectedKey){
      $('lookupHelp').textContent='Checking '+next+' in Jira…';
      let match;
      try{match=await verifyKey(next);}catch{/* Keep the typed key available for retry. */}
      if(request!==generation)return;
      if($('issues').disabled || match?.changed){
        $('lookupHelp').textContent='The meeting changed. Select Open again to switch work items.';
        return;
      }
      if(!match?.ok || match.evidence?.key!==next){
        $('lookupHelp').textContent='Cannot verify '+next+'. Check the key and your Jira access, then try again.';
        return;
      }
    }
    if(!Array.from($('issues').options).some(o=>o.value===next)){
      node($('issues'),'option',next).value=next;
    }
    $('recent').hidden=false;
    select(next);
  };
  $('directKey').oninput=()=>{
    generation++;
    $('lookupHelp').textContent='';
  };
  if(!createIssue)return;
  const button=$('createIssue');
  button.hidden=false;
  button.onclick=async()=>{
    const request=++generation;
    const current=()=>request===generation && !button.hidden && !$('issues').disabled;
    $('lookupHelp').textContent='';
    try{
      await createIssue(async event=>{
        const created=event?.payload??event;
        if(!current() || !created?.length)return;
        if(resolveCreated && created.length===1 && created[0]?.issueId){
          $('lookupHelp').textContent='Checking the new work item in Jira…';
          let match;
          try{match=await resolveCreated(created[0].issueId);}catch{/* Keep manual lookup available. */}
          if(!current())return;
          if(match?.ok && inProject(match.key)){
            $('directKey').value=match.key;
            $('lookupHelp').textContent='Created '+match.key+'. Select Open to start your meeting.';
            $('directKey').focus();
            return;
          }
        }
        $('lookupHelp').textContent='Enter the new key from Jira or retry the list once Jira has indexed it.';
        $('directKey').focus();
      });
    }catch{
      if(current())$('lookupHelp').textContent='Use Create in the Jira toolbar, then enter the new key here.';
    }
  };
}

export function bindTurn(draft,room){
  // The work-item lookup has its own form, even when hidden on an issue.
  draft.form.onsubmit=event=>{
    event.preventDefault();
    const value=draft.value;
    draft.value='';
    if(room.accept(value)===false)draft.value=value;
  };
}

export function bindTranscript($,importEvents,available,onDraft){
  let version=0,reading=false;
  const excerpt=$('excerpt'),file=$('events'),error=$('fileError');
  const pending=()=>reading || !!excerpt.value.trim();
  const clear=()=>{
    version++;
    reading=false;
    excerpt.value=file.value=error.textContent='';
    $('importer').open=false;
  };
  function update(){
    const blocked=!available();
    file.disabled=blocked || pending();
    excerpt.disabled=blocked;
    $('loadExcerpt').disabled=blocked || reading || !pending();
    $('discardExcerpt').hidden=!pending();
  }
  function load(text){
    if(!available())return;
    importEvents(text);
    clear();
    update();
    onDraft();
  }
  $('discardExcerpt').onclick=()=>{clear();update();onDraft();};
  excerpt.oninput=()=>{
    reading=false;
    version++;
    error.textContent='';
    update();
    onDraft();
  };
  $('loadExcerpt').onclick=()=>{
    if(reading || !pending())return;
    version++;
    try{load(excerpt.value);}catch(e){error.textContent=e.message;}
  };
  file.onchange=async()=>{
    const selected=file.files[0];
    if(!selected || pending() || !available())return;
    const request=++version;
    file.value='';
    reading=true;
    error.textContent='Reading transcript…';
    update();
    onDraft();
    try{
      if(selected.size>48000)throw Error('Choose a shorter excerpt, up to 12,000 characters.');
      const text=await selected.text();
      if(request===version){
        error.textContent='';
        load(text);
      }
    }catch(e){if(request===version)error.textContent=e.message;}
    finally{
      if(request===version){
        reading=false;
        update();
        onDraft();
      }
    }
  };
  return {pending,clear,update};
}

// Only Jira identifiers may form a target. Never route transcript text or
// an arbitrary URL through the Forge bridge.
export function evidencePath(key,commentId){
  if(typeof key!=='string'||!/^[A-Z][A-Z0-9_]*-[1-9]\d*$/.test(key))return null;
  if(commentId===undefined)return '/browse/'+key;
  if(typeof commentId!=='string'||!/^[1-9]\d*$/.test(commentId))return null;
  return '/browse/'+key+'?focusedCommentId='+commentId;
}

export async function mount({invoke, context, createIssue, openJira}) {
  const $ = id => document.getElementById(id);

  function button(parent,label,handler,disabled=false,cls='') {
    const el=node(parent,'button',label,cls);
    el.disabled=disabled;
    el.onclick=handler;
    return el;
  }
  function sourceLink(parent,target,commentId){
    if(isDemo || !openJira)return;
    const path=evidencePath(target,commentId);
    if(!path)return;
    const title=commentId?'Open comment '+commentId:'Open '+target;
    const link=button(parent,title+' ↗',async()=>{
      if(!link.isConnected || link.disabled)return;
      link.disabled=true;
      try{await openJira(path);}
      catch{
        if(link.isConnected)link.textContent='Could not open Jira. Retry '+(commentId?'comment '+commentId:target)+' ↗';
      }finally{link.disabled=false;}
    },false,'sourceLink');
    link.title=title+' in a new tab';
  }
  let audio='off', state, key, paired=false, isDemo=false, projectReady=false;
  const transcript=bindTranscript($,text=>room.importEvents(text),
    ()=>!!key && !paired && !state.posting && !state.turns.length && ['off','pack'].includes(audio),
    ()=>render(state));
  if(speechBlocked(document)){
    for(const id of ['listen','lang','status'])$(id).hidden=true;
    $('privacy').textContent='This page blocks on-device listening. Connect Vivic Live, import a meeting or type below. No audio is sent to a cloud service.';
  }
  const voice=localVoice(window,{
    onPlayback(phase){
      if(phase==='summary'){$('playback').textContent='Speaking summary… Full answer below.';return;}
      $('playback').textContent=({speaking:'Speaking…',finished:'Answer finished',cancelled:'Playback cancelled',withdrawn:'Cancelled before playback',failed:'Playback unavailable. Read the answer below.'})[phase];
    },
    onStatus(mode,message){
      audio=mode;
      $('message').textContent=message;
      if(state)render(state);
    },
    onFinal(text,spoken){room.accept(text,spoken);},
    onUnfinished(){room.unfinished();},
    onPartial(text){$('partial').textContent=text;},
  });
  function focusPicker(){
    if(!key)($('recent').hidden?$('directKey'):$('issues')).focus();
  }
  function showTrial(s){
    const step=s.example;
    $('entry').hidden=!key || !!step;
    $('startup').hidden=!!key;
    $('reset').hidden=!key && !step;
    $('reset').textContent=step?'Exit example':'Clear session';
    $('trial').hidden=(!key && !projectReady) || (!step && (s.turns.length>0 || !!s.handoff || !!s.retirement || s.reading ||
      s.posting || paired || transcript.pending() || !!$('draft').value.trim() || !['off','pack'].includes(audio)));
    $('trialTitle').textContent=['Try a release decision','1 of 2 · Initial plan','2 of 2 · Revised plan'][step];
    if(!key){
      $('trialText').textContent=[
        'Try two sample turns without a work item. No microphone or comments.',
        'Both platforms at 25%. Interrupt to narrow the release.',
        'Only Android at 5%. Choose a work item to check this plan against Jira.'
      ][step];
      $('trialAction').textContent=['Preview without a work item','Interrupt with a correction','Choose a work item'][step];
      return;
    }
    $('trialText').textContent=[
      'Check two sample turns against '+(isDemo?'simulated data':'this Jira issue')+'. No microphone or comments.',
      'Both platforms at 25%. Change the plan, even while the first check is running.',
      'Only Android at 5%. The earlier plan is retired. Check the visible blockers before deciding.'
    ][step];
    $('trialAction').textContent=['Try read-only example','Interrupt with a correction','Start a new meeting'][step];
  }
  function render(s){
    state=s;
    showTrial(s);
    const active=audio==='listening' || audio==='checking';
    $('install').hidden=audio!=='pack';
    $('install').disabled=s.posting;
    $('listen').textContent=active?'Stop listening':'Start listening';
    if(s.turns.length)transcript.clear();
    const importing=transcript.pending();
    $('listen').disabled=s.posting || audio==='installing' || importing || (s.overflow && !active);
    $('pair').disabled=importing && !paired;
    $('blockers').disabled=$('owner').disabled=importing || s.posting || s.overflow;
    $('lang').disabled=active || s.posting || audio==='installing';
    $('status').className=active?'muted on':'muted';
    $('status').textContent=audio==='listening'?'Listening':active?'Checking…':'Mic off';
    $('reset').disabled=s.posting;
    $('issues').disabled=$('directKey').disabled=$('openKey').disabled=s.posting;
    $('draft').disabled=importing || (s.posting && !s.accepting);
    $('add').disabled=$('draft').disabled || s.overflow;
    $('importer').hidden=!!s.turns.length || !key;
    $('importHint').textContent=!key || s.turns.length?'':importing?
      'Import or discard the transcript before continuing.':paired?
      'Disconnect Vivic Live before importing a recorded meeting.':'';
    transcript.update();
    $('count').textContent=s.turns.length+(s.turns.length===1?' turn':' turns');
    $('phase').textContent=s.withdrawing?'Withdrawing':s.accepting?'Accepting':s.reading?'Checking handoff':s.posting?'Posting':s.checking?'Checking Jira':s.checked?'Review':s.selected?'Check required':'Waiting';
    if(!key && s.example)$('phase').textContent='Local preview';
    if(s.overflow)$('phase').textContent='Meeting full';
    $('notice').textContent=(s.overflow?'200 turns reached. New speech and text were not added. Clear session to review the latest plan. Your typed draft will stay. ':'')+(s.error||s.notice);
    const reply=$('reply');
    reply.replaceChildren();
    reply.hidden=!s.query;
    if(s.query){
      const {topic,index,zh}=s.query;
      node(reply,'small','Relay · Turn '+index+' · '+(key||'No issue selected'));
      if(!key) node(reply,'p','Choose an issue first, then ask again.');
      else if(s.checking||s.refreshing||s.reading)node(reply,'p',zh?'正在核对 Jira…':'Checking Jira…');
      else if(s.evidence){
        const message=answer(s.evidence,topic,zh,s.handoff,s.sourceId);
        node(reply,'p',message);
        const controls=node(reply,'div','','row');
        button(controls,zh?'朗读回答':'Read answer aloud',()=>{
          if(state.query===s.query && state.evidence===s.evidence && state.handoff===s.handoff && !state.refreshing &&
             !voice.read(message,zh?'zh-CN':'en-US'))$('message').textContent='No local voice for this language.';
        });
        button(controls,zh?'停止朗读':'Stop reading',voice.stopAudio);
      }else node(reply,'p','No verified answer. Refresh Jira to try again.');
    }
    $('source').hidden=!key;
    $('refresh').disabled=s.refreshing || s.checking || s.posting;
    const facts=$('facts'), evidence=s.evidence;
    facts.replaceChildren();
    if(evidence){
      const issueLine=node(facts,'p',evidence.key+' · '+evidence.status);
      sourceLink(issueLine,evidence.key);
      node(facts,'p',evidence.appAssignee?answer(evidence,'owner',false):
        evidence.assignee==='Unassigned'?'No one is assigned to this issue.':'Assigned to '+evidence.assignee+'. Assignment does not confirm a handoff.','muted');
      if(!evidence.pending.length)node(facts,'p','No unresolved blocking links visible. This does not confirm release approval.');
      for(const d of evidence.pending){
        const blocker=node(facts,'p','Blocked by '+d.key+' · '+(d.status||'Unknown status'),'rule');
        sourceLink(blocker,d.key);
      }
    }
    $('asof').textContent=s.refreshing||s.checking?'Checking Jira…':s.sourceError||
      (s.observedAt?'Checked at '+new Date(s.observedAt).toLocaleTimeString():'Refresh to check this issue.');
    $('receipt').textContent=s.receipt?'Last '+(isDemo?'simulated ':'')+'comment · '+s.receipt:'';
    if(s.receipt && s.handoff?.commentId!==s.receipt && s.retirement?.commentId!==s.receipt)
      sourceLink($('receipt'),key,s.receipt);
    const list=$('transcript'), review=$('review');
    list.replaceChildren();
    review.replaceChildren();
    const labels={ack:'Acknowledgment',question:'Question',control:'Playback control',correction:'Possible correction',statement:'Statement'};
    const choices=s.overflow?new Map():reviewChoices(s.turns);
    for (const t of s.turns) {
      const choice=choices.get(t.index);
      const selected=s.selected?.index===t.index;
      const el=node(list,'div','','turn'+(selected?' selected':''));
      node(el,'small','#'+t.index+' · '+labels[t.kind]);
      node(el,'p',t.text);
      if(t.replacedBy==='desk')node(el,'small','Revised in Vivic Live. Restate the current plan here.');
      else if(t.replacedBy || choice?.superseded)node(el,'small','Revised in turn '+(t.replacedBy || choice.superseded)+'. Restate this proposal to use it again.');
      else if(choice?.conflict)node(el,'small','Stop condition changed. Restate the scope and final limit together.');
      else if(choice?.includedIn)node(el,'small','Review with the stop condition in turn '+choice.includedIn+'.');
      else if(choice?.text.length>400)node(el,'small','Restate the full proposal in 400 characters or fewer.');
      else if(choice && key){
        if(choice.scopeIndex)node(el,'small','Check the release scope and stop condition together. Only these two turns are sent for review.');
        button(el,selected?'Recheck Jira':choice.scopeIndex?'Check turns '+choice.scopeIndex+' + '+t.index:'Check this turn',()=>{
          room.select(t.index,choice.scopeIndex);
          if (innerWidth<741) $('right').scrollIntoView({block:'start'});
        },s.posting || !key || (selected && s.checking));
      }
    }
    if(s.overflow){
      node(review,'h3','This meeting is full');
      node(review,'p','A later turn could change the plan. Clear session and restate the complete decision before reviewing or accepting.');
      if(s.posting)node(review,'p','A Jira request is still pending. Check its result before continuing.');
      return;
    }
    if(!s.selected){
      if(key && (canReadLatest(s) || s.receiptTurn || (s.receipt && !isDemo))){
        const earlier=!!s.receipt && !s.receiptTurn;
        if(earlier)node(review,'p','Local changes do not retire a posted handoff. Check the earlier comment before relying on it.','muted');
        const row=node(review,'div','','row');
        button(row,s.reading?'Checking handoff…':earlier?'Review earlier handoff':s.receiptTurn?'Check posted handoff':'Check latest handoff',()=>room.checkHandoff(null,earlier),s.refreshing || s.reading || s.posting);
        if(s.handoff || s.retirement){
          const h=s.handoff || s.retirement;
          node(review,'h3',(isDemo?'Simulation · ':'')+(h.stale?'Outdated proposal':'Proposal')+' · Comment '+h.commentId);
          if(h.commentId)sourceLink(review,key,h.commentId);
          if(h.stale){
            node(review,'p','This proposal cannot be accepted. Check the original comment in Jira before withdrawing it.');
          }else{
            node(review,'p',h.plan,'box');
            node(review,'p','Acceptance records responsibility for this version only. It does not approve release or change the assignee.','muted');
            if(h.acceptedAt)node(review,'p',h.assignee+' accepted · '+new Date(h.acceptedAt).toLocaleString());
            else if(s.receiptTurn)node(review,'p','Not accepted. '+(h.reason||'Check the assignee in Jira.'));
            else if(h.canAccept){
              const actions=node(review,'div','','row');
              button(actions,isDemo?'Simulate acceptance as Sam':'I accept this handoff',()=>{
                if(!['checking','listening'].includes(audio) && !transcript.pending() && !$('draft').value.trim())room.checkHandoff(h);
              },active || s.refreshing || transcript.pending() || !!$('draft').value.trim(),'primary');
              if(active || transcript.pending() || $('draft').value.trim())node(review,'p','Finish listening and clear any unfinished text before accepting.');
            }else node(review,'p',h.reason);
          }
          if(h.canWithdraw){
            const box=node(review,'details','');
            node(box,'summary','Withdraw this handoff');
            node(box,'p','This version will no longer be available for acceptance. Any earlier acceptance becomes historical. The Jira comment stays. This cannot be undone.');
            button(box,'Withdraw handoff · Keep comment '+h.commentId,()=>room.withdraw(h),s.posting || s.refreshing);
          }
          return;
        }
      }
      node(review,'h3','Which plan should the team follow?');
      node(review,'p',evidence?evidence.question:'Choose a work item and add a proposal to review it against Jira.');
      for(const [n,msg] of [['01','Add a proposal by voice or text.'],['02','Check it against visible Jira dependencies.'],['03','Confirm the exact comment before posting.']]){
        const row=node(review,'div','','example');
        node(row,'b',n);
        node(row,'span',msg);
      }
      node(review,'p','A new statement withdraws the previous preview. Nothing is posted automatically.','muted');
      return;
    }
    const {scopeIndex,index}=s.selected;
    const title=scopeIndex?'Turns '+scopeIndex+' + '+index:'Turn '+index;
    const target=scopeIndex || index;
    const previous=s.turns.filter(t=>t.replacedBy===target || choices.get(t.index)?.superseded===target);
    const prior=previous[0];
    if(prior){
      node(review,'h3','What changed');
      const changes=node(review,'div','','changes');
      const pair=reviewChoices(previous.map(t=>({...t,replacedBy:null}))).get(prior.index);
      node(changes,'small','Superseded · '+(pair?.scopeIndex?'Turns '+pair.scopeIndex+' + ':'Turn ')+prior.index);
      node(changes,'p',pair?.text || prior.text,'prior');
      node(changes,'small','Current · '+title);
      node(changes,'p',s.selected.text,'current');
    }else{
      node(review,'h3',title);
      node(review,'p',s.selected.text);
    }
    if(!key){
      node(review,'p','Sample only · Jira has not checked this plan. Opening a work item checks the current turn without posting.','box');
      if(s.example===2 && innerWidth<741)button(review,'Choose a work item',focusPicker,false,'primary');
      return;
    }
    if(s.checking)node(review,'p','Checking Jira… You can keep talking.','muted');
    if(!s.checked)return;
    const snapshot=s.checked;
    const r=snapshot.review;
    const speech=(r.pending.length?'Blocked by '+r.pending[0].key+
      (r.pending.length>1?' and '+(r.pending.length-1)+' more. ':'. '):'No unresolved blocking links visible. ')+r.question;
    const row=node(review,'div','','row');
    button(row,'Read check aloud',()=>{
      if(state.checked===snapshot && !state.refreshing && !voice.read(speech,'en-US')) $('message').textContent='No local English voice is available. Read the check below.';
    },s.refreshing);
    button(row,'Stop playback',voice.stopAudio);
    node(review,'h3','Comment preview');
    const box=node(review,'div','','box');
    for(const line of r.lines)node(box,'p',line);
    if(s.example){
      node(review,'p','Read-only example · No comment will be posted.','muted');
      return;
    }
    const drafting=!!$('draft').value.trim();
    node(review,'p',active?'Stop listening and review the proposal before posting.':drafting?'Add or clear your unfinished turn before posting.':'Everyone who can read this issue can see the comment.','muted');
    const controls=node(review,'div','','row');
    button(controls,isDemo?'Simulate post':'Post proposal to '+key,()=>{
      if(!['checking','listening'].includes(audio) && !$('draft').value.trim() && state.checked===snapshot){voice.stopAudio();room.post(snapshot);}
    },active || drafting || s.posting || s.refreshing,'primary');
  }
  const room=makeRoom((name,data)=>meetingRequest(invoke,name,{...data,issueKey:key}),render,voice.stopAudio,Date.now,()=>!!key);
  const link=liveLink({invoke,room,voice,view:()=>state,
    show(message,active){
      paired=active;
      transcript.update();
      showTrial(state);
      $('pairCode').hidden=active;
      $('pair').textContent=active?'Disconnect':'Connect live';
      $('linkStatus').textContent=message;
      if(!active)$('autoRead').checked=$('deskRead').checked=false;
    },
    speak(evidence,topic,sendCue){
      if(($('autoRead').checked || $('deskRead').checked) && !document.hidden){
        $('playback').textContent='Preparing playback…';
        const summary=topic==='owner'?(evidence.appAssignee?'app':evidence.assignee==='Unassigned'?'vacant':'person')
          :topic==='blockers'?(evidence.pending.length?'blocked':'clear'):'status';
        if($('deskRead').checked){
          $('playback').textContent='Routing summary to the paired desk';
          void sendCue(summary).then(r=>{if(!r?.ok)$('playback').textContent='Desk summary unavailable';})
            .catch(()=>{$('playback').textContent='Desk summary unavailable';});
        }else if(!voice.read(answer(evidence,topic,false),'en-US',summary))
          $('playback').textContent='No local voice available. Read the answer below.';
      }
    }
  });
  $('pair').onclick=()=>{
    const code=$('pairCode').value.trim();
    $('pairCode').value='';
    void link.connect(key,code);
  };
  $('deskRead').onchange=()=>{
    if($('deskRead').checked){$('autoRead').checked=false;voice.stopAudio();}
  };
  $('autoRead').onchange=()=>{
    if($('autoRead').checked)$('deskRead').checked=false;
    voice.stopAudio();
    if($('autoRead').checked)window.speechSynthesis?.getVoices();
  };
  $('draft').oninput=()=>{if(state.handoff||state.checked)render(state);else showTrial(state);};
  $('listen').onclick=()=>['off','pack'].includes(audio)?voice.start($('lang').value):voice.stop();
  $('install').onclick=()=>voice.install($('lang').value);
  $('lang').onchange=()=>voice.stop();
  const refresh=()=>{if(key && !document.hidden)room.refresh();};
  $('refresh').onclick=refresh;
  function clearRoom(){
    link.disconnect();
    transcript.clear();
    $('draft').value='';
    voice.stop();room.reset();
  }
  $('reset').onclick=()=>{
    if(state.posting)return;
    const retained=state.overflow?$('draft').value:'';
    clearRoom();
    if(retained){$('draft').value=retained;$('draft').focus();}
    refresh();
  };
  $('trialAction').onclick=()=>{
    if($('trial').hidden)return;
    if(!key && state.example===2)return focusPicker();
    if(state.example===2){clearRoom();refresh();$('draft').focus();return;}
    transcript.clear();
    room.tryRelease();
    if(state.example===2 && innerWidth<741)$('right').scrollIntoView({block:'start'});
  };
  for(const [id,question] of [['blockers','Relay, what is blocking us?'],['owner','Relay, who owns it?']]){
    $(id).onclick=()=>{if(key && !state.posting)room.accept(question);};
  }
  bindTurn($('draft'),room);
  // Avoid polling an abandoned tab. Manual refresh and final server-side
  // revalidation remain available even when the meeting is idle.
  let lastActivity=Date.now();
  const touch=()=>{lastActivity=Date.now();};
  document.addEventListener('input',touch);
  document.addEventListener('click',touch);
  const timer=setInterval(()=>{
    if((audio==='listening'||Date.now()-lastActivity<300000) &&
        state.observedAt && Date.now()-state.observedAt>=60000) refresh();
  },15000);
  window.addEventListener('pagehide',()=>{clearInterval(timer);link.disconnect();voice.stop();});
  document.addEventListener('visibilitychange',()=>{
    // The local microphone desk can be in a second tab. Never speak while hidden.
    if(document.hidden){$('deskRead').checked=$('autoRead').checked=false;voice.stop('Jira playback paused. A paired local microphone stays active until you end the session.');}
    else {touch();refresh();}
  });
  $('retry').onclick=()=>window.location.reload();
  try {
    const ctx=await waitForJira(context,$);
    key=ctx.extension?.issue?.key;
    isDemo=!!ctx.simulated;
    $('pairing').hidden=isDemo;
    if(!key && ctx.extension?.project?.key){
      const project=ctx.extension.project.key;
      $('key').textContent=project;
      projectReady=true;
      render(state);
      const result=meetingRequest(invoke,'meetingChoices',{});
      const projectId=ctx.extension.project.id;
      projectPicker($,project,result,next=>{
        if(next===key)return;
        const preview=!key && state.example && state.selected;
        if(!preview)clearRoom();
        key=next;
        $('createIssue').hidden=!!key||!createIssue||!projectId;
        $('key').textContent=key||project;
        if(preview)room.select(preview.index);
        else {render(state);refresh();}
      },createIssue && projectId ? close=>createIssue(String(projectId),close) : null,
      issueId=>meetingRequest(invoke,'createdIssueKey',{issueId}),
      async issueKey=>{
        const prior=state,draft=$('draft').value,pending=transcript.pending();
        const match=await meetingRequest(invoke,'meetingEvidence',{issueKey});
        if(prior!==state || draft!==$('draft').value || pending!==transcript.pending())return {changed:true};
        return match;
      });
      return;
    }
    if (!key) throw Error();
    $('key').textContent=(isDemo?'Local demo · ':'')+key;
    render(state);
    refresh();
  } catch {
    $('key').textContent='Jira unavailable';
    $('startupTitle').textContent='Could not load Jira';
    $('startupHelp').textContent='Retry or open VIVIC Relay meeting from an issue you can read.';
    $('retry').hidden=false;
  }
}
