import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { issueEvidence, planText, reviewPlan } from './core/relay.js';
import { paragraph, text } from './jira/cardToAdf.js';
import { resolveIssueKey, resolveProjectKey } from './core/issue.js';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const createOnly={keyPolicy:'FAIL_IF_EXISTS'};

export function meetingIssue(context, payload) {
  const fixed = context?.extension?.issue?.key;
  if (fixed) return fixed;
  if (context?.moduleKey !== 'relay-project') return null;
  const project = resolveProjectKey(context.extension?.project?.key);
  const key = resolveIssueKey(payload?.issueKey);
  return project && key?.startsWith(project + '-') ? key : null;
}

export async function meetingChoices(client, context) {
  const project = resolveProjectKey(context?.extension?.project?.key);
  if (context?.moduleKey !== 'relay-project' || !project) return {ok:false};
  const issues = await client.searchOpenIssues(project, 50);
  return {ok:true,issues:issues.filter(i=>i.key?.startsWith(project+'-'))
    .map(i=>({key:i.key,summary:String(i.fields?.summary || '').slice(0,100)}))};
}

// The native creation modal returns an ID, not a key. Re-read as the
// viewer and never send a foreign project's key or fields to the picker.
export async function createdIssueKey(client,context,payload) {
  const id=payload?.issueId;
  const project=resolveProjectKey(context?.extension?.project?.key);
  if(context?.moduleKey!=='relay-project' || context.extension?.issue || !project ||
     typeof id!=='string' || !/^[1-9][0-9]{0,18}$/.test(id))return {ok:false};
  const issue=await client.getIssueRaw(id);
  const key=resolveIssueKey(issue?.key);
  return issue?.id===id && key && key===issue.key && key.startsWith(project+'-')
    ? {ok:true,key} : {ok:false};
}

async function readSource(client,key) {
  if (!key) return null;
  const raw = await client.getIssueRaw(key);
  if (raw?.key !== key || !raw?.fields?.updated || !Array.isArray(raw.fields.issuelinks)) return null;
  const evidence = issueEvidence(raw);
  const sourceId = createHash('sha256').update(JSON.stringify([raw.id,raw.fields.assignee?.accountId,evidence])).digest('hex');
  return {raw,evidence,sourceId};
}

export async function meetingEvidence(client,key) {
  const source = await readSource(client,key);
  if (!source) return {ok:false};
  return {ok:true,evidence:source.evidence,sourceId:source.sourceId};
}

// The caller binds the issue to Forge's issue or project context. The preview ID detects
// changes, not authorization. Jira enforces user permissions on each request.
export async function relayReview(client, key, input, publish = false, store = null) {
  // Order the submission against desk revisions received in Forge, even
  // when the Jira request itself finishes after a correction.
  const submittedAt=publish?Date.now():null;
  const plan = planText(input?.plan);
  if (!key || !plan || plan.length > 400) {
    return {ok:false,message:'Open an issue and enter a proposal of up to 400 characters.'};
  }
  // Don't take the shared two-minute claim for a known read-only viewer.
  // Read the issue last so an intervening edit still invalidates the preview.
  const allowed = publish && store ? await client.commentPermission?.(key) : null;
  const source = await readSource(client,key);
  if (!source) {
    return {ok:false,message:'Jira could not verify the issue version or its links. Refresh and retry.'};
  }
  const {raw,sourceId} = source;
  const review = reviewPlan(raw, plan);
  const revision = createHash('sha256').update(JSON.stringify([raw.id,raw.fields.assignee?.accountId,review])).digest('hex');
  if (!publish) return {ok:true,review,revision,sourceId};
  if (revision !== input.revision) {
    return {ok:false,message:'The issue or plan changed. Review the latest evidence before posting.'};
  }
  if (allowed === false) {
    return {ok:false,kind:'forbidden',message:'You need Add Comments permission on this issue. An authorized teammate can review and post the plan now.'};
  }
  const doc = {type:'doc',version:1,content:review.lines.map(line=>paragraph(text(line)))};
  // The UI lock is per window. Claim this exact revision across resolvers
  // before calling Jira. Keep the claim after ambiguous network failures.
  if(store){
    try {
      await store.set('relay-post-'+revision,{pending:true},
        {...createOnly,ttl:{unit:'MINUTES',value:2}});
    } catch {
      return {ok:false,kind:'unreserved',message:'Could not reserve this version. Another post may be in progress. Check Jira comments before retrying in two minutes.'};
    }
    // The reservation serializes Relay callers, not Jira edits. Check the
    // reviewed facts again before issuing the irreversible comment request.
    const current=await readSource(client,key);
    if(current?.sourceId!==sourceId){
      return {ok:false,message:'Jira changed while reserving this proposal. No comment was posted. Review the latest evidence.'};
    }
  }
  let commentId;
  try {
    commentId = await client.addComment(key, doc);
  } catch (error) {
    // No unconditional delete here: a delayed response could release a
    // different caller's newer claim for the same revision.
    if (store && error?.name==='JiraError' && error.status===403) {
      return {ok:false,kind:'forbidden',message:'Jira denied comment permission. Ask an authorized teammate to review this plan after the two-minute reservation expires.'};
    }
    throw error;
  }
  if(!commentId)return {ok:false,message:'No receipt from Jira. Check the issue comments before posting again.'};
  const receipt={ok:true,commentId};
  if(!store)return receipt;
  // A comment changes Jira's updated time. Bind the receipt to the version
  // AFTER that write, only if the relevant fields and visible links still match.
  // Never turn a successful Jira write into a retry if indexing fails.
  try {
    const after=await readSource(client,key);
    const beforeFields=raw.fields;
    const comparable=({raw,evidence})=>digest([raw.id,raw.fields.assignee?.accountId,
      raw.fields.summary,raw.fields.description,{...evidence,updated:null}]);
    if(!after || after.raw.fields.updated===beforeFields.updated || comparable(source)!==comparable(after))
      return {...receipt,indexed:false};
    await store.set('relay-proposal-'+digest([raw.id,String(commentId)]),
      {sourceId:after.sourceId,body:digest(review.lines),submittedAt},createOnly);
    return {...receipt,indexed:true};
  } catch {return {...receipt,indexed:false};}
}

// Access is checked as the caller on every read. Never copy Jira comment
// text into storage or return a participant's account ID to the browser.
export async function handoff(client,store,key,actor,expected=null) {
  return resolveHandoff(client,store,key,actor,expected,false);
}

async function resolveHandoff(client,store,key,actor,expected,withdrawing) {
  const unavailable={ok:false,message:'No current handoff could be verified. Check the latest Jira comment.'};
  if(!key || (!actor && expected!==null))return unavailable;
  const source=await readSource(client,key);
  if(!source?.raw.id)return unavailable;
  const {raw,sourceId,evidence}=source;
  const missing={...unavailable,evidence,sourceId};
  const changed=current=>current?{ok:false,kind:'recheck',sourceId:current.sourceId,
    evidence:current.evidence,message:'Jira evidence no longer matches this proposal. The proposer should check the current assignee and blockers and post a new proposal. Only a different, assigned teammate can accept it.'}:unavailable;
  const latest=await client.latestComment(key);
  if(!latest?.id || latest.body?.type!=='doc' || !Array.isArray(latest.body.content))return missing;
  const id=String(latest.id);
  const sameComment=async()=>{
    const fresh=await client.latestComment(key);
    return !!fresh?.id && String(fresh.id)===id && fresh.author?.accountId===latest.author?.accountId &&
      fresh.created===latest.created && fresh.updated===latest.updated &&
      isDeepStrictEqual(fresh.body,latest.body);
  };
  const saved=await store.get('relay-proposal-'+digest([raw.id,id]));
  if(!saved)return missing;
  const lines=latest.body.content.map(block=>block?.type==='paragraph' && block.content?.length===1 &&
    block.content[0]?.type==='text'?block.content[0].text:null);
  if(digest(lines)!==saved.body || !latest.author?.accountId)return changed(source);
  const owner=raw.fields.assignee?.accountId;
  // Jira can return a newer comment than the issue snapshot. Restoring
  // identical text after an edit must not mint a new actionable version.
  const versionAt=stamp=>digest([raw.id,id,saved.sourceId,saved.body,stamp,latest.author.accountId]);
  const version=versionAt(latest.updated);
  const slot='relay-accepted-'+version;
  const retired='relay-retired-'+version;
  const withdrawn={...missing,kind:'recheck',
    message:'The proposer withdrew this handoff. Keep the comment as history and review a new proposal.'};
  if(!Number.isFinite(Date.parse(latest.created)) || !Number.isFinite(Date.parse(latest.updated)))
    return changed(source);
  if(latest.created!==latest.updated){
    // Retain the original withdrawal notice across edits without accepting
    // the edited comment or exposing any prior acceptance.
    if(await store.get('relay-retired-'+versionAt(latest.created)))return withdrawn;
    return changed(source);
  }
  const stale=saved.sourceId!==sourceId;
  const retirement={commentId:id,canWithdraw:true,stale,
    version:stale?digest(['withdraw',version,sourceId]):version};
  if(withdrawing){
    // Recheck identity and visibility even on retry. Only this private path
    // can return the original slot or acknowledge a previous withdrawal.
    if(!actor || actor!==latest.author.accountId)return unavailable;
    const alreadyWithdrawn=!!(await store.get(retired))?.at;
    const current=await readSource(client,key);
    if(current?.sourceId!==sourceId || !await sameComment())return unavailable;
    return {ok:false,retirement:{...retirement,original:version,alreadyWithdrawn}};
  }
  if(stale){
    // A changed issue must never revive an acceptance. The author can still
    // retire the original receipt after reviewing a new, withdrawal-only token.
    if(expected!==null)return changed(source);
    if(await store.get(retired))return withdrawn;
    if(!actor || actor!==latest.author.accountId)return changed(source);
    const current=await readSource(client,key);
    if(current?.sourceId!==sourceId)return changed(current);
    if(!await sameComment())return unavailable;
    return {...changed(current),retirement};
  }
  const canAccept=!evidence.appAssignee && !!actor && !!owner && owner===actor && actor!==latest.author.accountId;
  if(expected!==null){
    if(!canAccept || expected!==version)return unavailable;
    if(await store.get(retired))return withdrawn;
    // The receipt and withdrawal lookups can outlive Jira access or the
    // proposal itself. Recheck as the assignee before creating the durable
    // acceptance. A failed readback alone would leave a hidden acceptance.
    if(!await sameComment())return unavailable;
    const before=await readSource(client,key);
    if(before?.sourceId!==sourceId)return changed(before);
    try {
      await store.set(slot,{at:new Date().toISOString()},createOnly);
    }catch(error){
      if(!(await store.get(slot))?.at)throw error;
    }
    // Another user could have corrected the proposal during the store write.
    const current=await handoff(client,store,key,actor);
    return current.version===expected && current.acceptedAt?current:unavailable;
  }
  // Fetch both private records before checking Jira again. A slow
  // retirement lookup must not outlive the caller's last access check.
  const [acceptance,retirementRecord]=await Promise.all([store.get(slot),store.get(retired)]);
  const acceptedAt=acceptance?.at || null;
  // Don't report an acceptance if the issue changed while the comment and
  // receipt were being read. Return only the newly visible issue facts.
  const current=await readSource(client,key);
  if(current?.sourceId!==sourceId)return changed(current);
  // The issue fields may stay identical when another room posts, edits or
  // loses access to the source comment during this lookup.
  if(!await sameComment())return unavailable;
  // A withdrawal takes precedence even if an acceptance was already recorded.
  if(retirementRecord)return withdrawn;
  return {ok:true,version,commentId:id,plan:lines[1],assignee:evidence.assignee,
    submittedAt:saved.submittedAt??null,
    canWithdraw:!!actor && actor===latest.author.accountId,
    sourceId,evidence,acceptedAt,canAccept:canAccept && !acceptedAt,
    reason:evidence.appAssignee?'Assign a person and review the new version.':!owner?'No assignee. Assign a teammate in Jira, then review a new proposal.':owner===latest.author.accountId?'The proposer cannot accept their own handoff. Assign a different teammate in Jira and review a new proposal.':
      'Only the assigned teammate can accept this version.'};
}

// Only an explicit action by the author can retire the exact version shown.
// Preserve Jira and any prior acceptance record. A new post gets a new key.
export async function withdrawHandoff(client,store,key,actor,version) {
  const unavailable={ok:false,message:'Withdrawal unconfirmed. Check the latest handoff.'};
  if(!actor || !version || typeof version!=='string')return unavailable;
  const checked=await resolveHandoff(client,store,key,actor,null,true);
  const current=checked.retirement;
  if(!current?.canWithdraw || current.version!==version)return unavailable;
  const receipt={ok:true,withdrawn:true,version,commentId:current.commentId};
  if(current.alreadyWithdrawn)return receipt;
  const slot='relay-retired-'+current.original;
  try{
    await store.set(slot,{at:new Date().toISOString()},createOnly);
  }catch{
    if(!(await store.get(slot))?.at)return unavailable;
  }
  return receipt;
}
