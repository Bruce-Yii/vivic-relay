import { normalizeIssue, isBlockingLink } from './issue.js';

import { RELAY_TITLE, RELAY_END } from './generatedComments.js';

export function planText(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
}

// Never present an issue assignee as someone who accepted an on-call shift.
export function issueEvidence(raw) {
  const issue = normalizeIssue(raw);
  const dependencies = issue.links.filter(isBlockingLink)
    .map(({key,status,statusCategory}) => ({key,status,statusCategory}))
    .sort((a,b) => a.key.localeCompare(b.key));
  const pending = dependencies.filter(d => d.statusCategory !== 'done');
  const question = pending.length
    ? 'Which dependency must clear before this plan can proceed?'
    : !issue.assignee?.accountId ? 'Who will take responsibility for this work?'
      : 'Who will confirm the stop condition and accept the handoff?';
  return {
    key: issue.key, updated: issue.updated, status: issue.status,
    assignee: issue.assignee?.displayName || 'Unassigned',
    ...(raw.fields?.assignee?.accountType==='app'?{appAssignee:true}:{}),
    dependencies, pending, question,
  };
}

export function reviewPlan(raw, proposal) {
  const plan = planText(proposal);
  if (!plan || plan.length > 400) throw new Error('Invalid proposal');
  const evidence = issueEvidence(raw);
  return {
    ...evidence, plan,
    // Shared comments never include linked issue names, keys or private comments.
    lines: [RELAY_TITLE, plan, evidence.question, RELAY_END],
  };
}

// Local sequence guards prevent a late reply from resurrecting an old proposal,
// even if someone changes A → B → A while the first request is still running.
export function reviewGate() {
  let current = 0;
  return {
    invalidate() { current++; },
    async run(request, deliver) {
      const id = ++current;
      let result;
      try { result = await request(); }
      catch { result = {ok:false,message:'Could not check Jira. Review the plan again.'}; }
      if (id === current) deliver(result);
    },
  };
}
