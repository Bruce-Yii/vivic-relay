import { MeetingNotes } from './MeetingNotes';
import React, { useEffect, useRef, useState } from 'react';
import { Button, ButtonGroup, Heading, Label, LoadingButton, SectionMessage, Stack, Text, Textfield } from '@forge/react';
import { invoke } from '@forge/bridge';
import { reviewGate } from '../core/relay.js';

export function Relay({ issueKey }) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState('');
  const [state, setState] = useState({});
  const gate = useRef(reviewGate());
  const posting = useRef(false);
  const current = useRef(null);
  useEffect(() => () => gate.current.invalidate(), []);

  function edit(value) {
    if (posting.current) return;
    gate.current.invalidate();
    current.current = null;
    setPlan(value);
    setState({});
  }

  function review() {
    if (posting.current) return;
    current.current = null;
    setState({checking:true});
    gate.current.run(() => invoke('reviewRelay', {plan}), result => {
      current.current = result?.ok ? result : null;
      setState(result?.ok ? result : {error: result?.message || 'Review failed. Try again.'});
    });
  }

  async function post() {
    if (posting.current || current.current !== state || !state.review) return;
    posting.current = true;
    current.current = null;
    setState({ ...state, posting:true });
    try {
      const result = await invoke('postRelay', {plan,revision:state.revision});
      setState(result?.ok ? {receipt:result.commentId,indexed:result.indexed} : {
        error: result?.message || 'Check the issue comments before trying again.',
      });
    } catch {
      setState({error:'Jira did not confirm the post. Check the issue comments before retrying.'});
    } finally {
      posting.current = false;
    }
  }

  function checkHandoff(expected=null){
    if(posting.current || (expected && (!expected.canAccept || expected!==current.current)))return;
    const writing=!!expected;
    current.current=null;
    posting.current=writing;
    setState({reading:true,posting:writing});
    return gate.current.run(()=>writing?invoke('acceptHandoff',{version:expected.version}):invoke('readHandoff',{}),result=>{
      posting.current=false;
      if(result?.ok && result.version && (!writing || (result.version===expected.version && result.acceptedAt))){
        current.current=result;
        setState({handoff:result});
      }else if(!writing && result?.kind==='recheck' && result.retirement?.stale &&
               result.retirement.canWithdraw && result.retirement.commentId && result.retirement.version){
        current.current=result.retirement;
        setState({handoff:result.retirement});
      }else setState({error:writing?'Acceptance unconfirmed. Check the latest handoff.':result?.kind==='recheck'?result.message:'No current handoff verified. Check the latest comment and permissions.'});
    });
  }

  async function withdraw(expected){
    if(posting.current || !expected?.canWithdraw || expected!==current.current || !state.confirming)return;
    posting.current=true;
    current.current=null;
    setState({reading:true,posting:true});
    let done=false;
    try{
      const r=await invoke('withdrawHandoff',{version:expected.version});
      done=r?.ok && r.withdrawn && r.version===expected.version && r.commentId===expected.commentId;
    }catch{/* Check the receipt instead of automatically retrying a write. */}
    posting.current=false;
    setState(done?{notice:'Handoff withdrawn. Jira comment '+expected.commentId+' remains as history.'}:
      {error:'Withdrawal unconfirmed. Check the latest handoff before continuing.'});
  }

  if (!open) return <Stack space="space.100">
    <ButtonGroup>
      <Button isDisabled={!!state.posting} onClick={() => {edit('');setOpen(true);}}>Review a meeting decision</Button>
      <LoadingButton isLoading={!!state.reading} isDisabled={!!state.reading} onClick={()=>checkHandoff()}>Check latest handoff</LoadingButton>
    </ButtonGroup>
    {state.error && <Text>{state.error}</Text>}
    {state.notice && <Text>{state.notice}</Text>}
    {state.handoff && <Stack space="space.100">
      <Text weight="semibold">{issueKey} · Comment {state.handoff.commentId}</Text>
      {state.handoff.stale?<Text>Outdated proposal. This cannot be accepted. Check the original Jira comment before withdrawing it.</Text>:<>
        <Text>{state.handoff.plan}</Text>
        {state.handoff.evidence.pending.map(d=><Text key={d.key}>Blocked by {d.key} · {d.status || 'Unknown'}</Text>)}
        <Text size="small">Responsibility for this version only. No release approval or reassignment.</Text>
        {state.handoff.acceptedAt?<Text>{state.handoff.assignee} accepted · {state.handoff.acceptedAt}</Text>:
          state.handoff.canAccept?<Button onClick={()=>checkHandoff(state.handoff)}>I accept this handoff</Button>:<Text>{state.handoff.reason}</Text>}
      </>}
      {state.handoff.canWithdraw && (state.confirming?<Stack space="space.100">
        <Text>This version cannot be accepted again. Any earlier acceptance becomes historical. The Jira comment stays. This cannot be undone.</Text>
        <ButtonGroup>
          <Button onClick={()=>setState({...state,confirming:false})}>Cancel</Button>
          <Button onClick={()=>withdraw(state.handoff)}>Confirm withdrawal</Button>
        </ButtonGroup>
      </Stack>:<Button onClick={()=>setState({...state,confirming:true})}>Withdraw this handoff</Button>)}
    </Stack>}
  </Stack>;
  const r = state.review;
  return (
    <Stack space="space.100">
      <Heading size="small">VIVIC Relay · Meeting handoff</Heading>
      {state.receipt ? (
        <SectionMessage appearance="success" title="Proposal recorded">
          <Text>Jira comment {String(state.receipt)} on {issueKey}. {state.indexed===false?'Tracking unavailable. Check Jira before taking action.':'The owner has not confirmed acceptance here.'}</Text>
        </SectionMessage>
      ) : (
        <Stack space="space.100">
          <MeetingNotes disabled={Boolean(state.posting)} onSelect={edit}
            onInvalidate={() => { gate.current.invalidate(); current.current = null; setState({}); }} />
          <Label labelFor="relay-plan">What did the team propose?</Label>
          <Textfield id="relay-plan" name="relay-plan" value={plan} maxLength={400}
            placeholder="Android only, 5% rollout. Sam to monitor."
            isDisabled={Boolean(state.posting)} onChange={event => edit(event.target.value)} />
          <Text size="small">Edit the plan at any time to discard an earlier check.</Text>
          {state.error && <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>}
          {r && (
            <Stack space="space.100">
              <Text weight="semibold">{r.key} · {r.status} · Assigned to {r.assignee}</Text>
              <Text size="small">Visible blocking links only · No deployment approval</Text>
              {r.pending.length ? r.pending.map(d => (
                <Text key={d.key}>{d.key} · {d.status || 'Status unknown'} · Check before proceeding</Text>
              )) : <Text>No unresolved blocking links visible.</Text>}
              <SectionMessage appearance="information" title="Comment preview">
                {r.lines.map((line,i) => <Text key={i}>{line}</Text>)}
              </SectionMessage>
              <Text size="small">Visible to anyone who can read {r.key}. Only the preview above will be posted.</Text>
              <LoadingButton appearance="primary" onClick={post} isLoading={Boolean(state.posting)}
                isDisabled={Boolean(state.posting)}>Post proposal to {r.key}</LoadingButton>
            </Stack>
          )}
        </Stack>
      )}
      <ButtonGroup>
        {!state.receipt && <LoadingButton onClick={review} isLoading={Boolean(state.checking)}
          isDisabled={!plan.trim() || Boolean(state.checking || state.posting)}>
          {r ? 'Recheck Jira' : 'Check Jira and preview'}
        </LoadingButton>}
        <Button isDisabled={Boolean(state.posting)} onClick={() => {edit(''); setOpen(false);}}>Close</Button>
      </ButtonGroup>
    </Stack>
  );
}
