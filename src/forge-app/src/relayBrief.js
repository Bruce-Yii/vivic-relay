import {resolveIssueKey} from './core/issue.js';
import {handoff} from './relayService.js';

// Keep the response small. Do not pass a version token, account ID, private
// comment, or any ability to accept on someone's behalf to the agent.
export async function relayBrief(client,store,input){
  const key=resolveIssueKey(input);
  if(!key)return {ok:false,kind:'usage',message:'Which Jira issue should I check for a handoff?'};
  const result=await handoff(client,store,key,null);
  if(!result.evidence)return {ok:false,kind:'unverified',message:'Cannot verify current Jira evidence. Open the issue and check access.'};
  const e=result.evidence;
  const verified=result.ok===true;
  const accepted=verified && !!result.acceptedAt;
  const blockers=e.pending.slice(0,5).map(d=>({key:d.key,status:d.status||'Unknown status'}));
  const omitted=e.pending.length-blockers.length;
  const lines=[
    key+' · '+e.status+' · Jira updated '+e.updated,
    verified?'Proposed handoff · Jira comment '+result.commentId+' · '+JSON.stringify(result.plan):
      result.kind==='recheck'?result.message:'No current Relay handoff verified. Do not rely on an earlier version.',
    'Jira assignee · '+e.assignee+(e.appAssignee?' (application account). Assign a person and review the new version.':''),
    accepted?'Accepted by '+e.assignee+' at '+result.acceptedAt+'.':
      'No verified acceptance for this version.',
    blockers.length?'Visible blockers · '+blockers.map(d=>d.key+' ('+d.status+')').join(', ')+
      (omitted?' and '+omitted+' more.':''):'No unresolved blocking links visible.',
    'This check does not establish release approval.',
  ];
  return {ok:true,issueKey:key,updated:e.updated,assignee:e.assignee,
    appAssignee:!!e.appAssignee,
    handoffStatus:accepted?'accepted':verified?'proposed':result.kind==='recheck'?'recheck':'unverified',
    ...(verified?{commentId:result.commentId,proposal:result.plan}:{}),
    ...(accepted?{acceptedAt:result.acceptedAt}:{}),
    blockers,omitted,text:lines.join('\n')};
}
