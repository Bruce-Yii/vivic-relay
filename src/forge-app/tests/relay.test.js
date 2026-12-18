import test from 'node:test';
import assert from 'node:assert/strict';
import { relayReview } from '../src/relayService.js';
import { reviewGate, reviewPlan } from '../src/core/relay.js';
import { normalizeIssue } from '../src/core/issue.js';
import { buildContextCard, postContextCard } from '../src/service.js';
import { badIssue, goodIssue, NOW, adf } from './fixtures.js';

function scenario() {
  const raw = badIssue();
  const comments = [];
  const client = {
    getIssueRaw: async () => raw,
    getIssue: async () => ({raw,comments}),
    addComment: async (key,body) => {
      assert.equal(key,raw.key);
      comments.push({body});
      return '101';
    },
  };
  return {client,raw,comments};
}

const plan = 'Android only, 5%. Sam to monitor.';

test('later edits discard late evidence, including an A to B to A correction', async () => {
  const gate = reviewGate(), seen = [];
  let resolve;
  const first = gate.run(() => new Promise(r => {resolve=r;}), x=>seen.push(x));
  gate.invalidate();
  await gate.run(async () => 'new A', x=>seen.push(x));
  resolve('old A');
  await first;
  assert.deepEqual(seen,['new A']);
});

test('a cancelled slow error cannot replace the latest review', async () => {
  const gate = reviewGate(), seen = [];
  const task = gate.run(async () => { throw Error('old'); },x=>seen.push(x));
  gate.invalidate();
  await task;
  assert.deepEqual(seen,[]);
});

test('proposal preview cites visible blockers privately and posting matches preview', async () => {
  const {client,raw,comments} = scenario();
  const p = await relayReview(client,raw.key,{plan});
  assert.equal(p.review.pending[0].key,'PROJ-88');
  assert.equal(comments.length,0);
  assert.equal((await relayReview(client,raw.key,{plan,revision:p.revision},true)).commentId,'101');
  assert.deepEqual(comments[0].body.content.map(b=>b.content[0].text),p.review.lines);
  assert.doesNotMatch(JSON.stringify(comments),/PROJ-88|Upgrade payment SDK/);
});

test('changed plan, linked status or parent version invalidates confirmation', async () => {
  const {client,raw,comments} = scenario();
  const {revision} = await relayReview(client,raw.key,{plan});
  const post = value => relayReview(client,raw.key,{plan:value,revision},true);
  assert.equal((await post(plan+' New plan')).ok,false);
  raw.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='done';
  assert.equal((await post(plan)).ok,false);
  raw.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='indeterminate';
  raw.fields.updated = '2026-12-19T00:00:00Z';
  assert.equal((await post(plan)).ok,false);
  assert.equal(comments.length,0);
});

test('incomplete Jira response, missing context, unreviewed or invalid plan cannot post', async () => {
  const {client,raw,comments} = scenario();
  for (const value of ['', ' ', 'x'.repeat(401), null, {}, plan]) {
    assert.equal((await relayReview(client,raw.key,{plan:value},true)).ok,false);
  }
  assert.equal((await relayReview(client,null,{plan})).ok,false);
  delete raw.fields.issuelinks;
  assert.equal((await relayReview(client,raw.key,{plan})).ok,false);
  assert.equal(comments.length,0);
});

test('missing status stays unresolved and outward links are not blockers', () => {
  const raw=badIssue(), link=raw.fields.issuelinks[0];
  delete link.inwardIssue.fields.status;
  assert.equal(reviewPlan(raw,plan).pending.length,1);
  link.outwardIssue=link.inwardIssue;
  delete link.inwardIssue;
  assert.equal(reviewPlan(raw,plan).pending.length,0);
});

test('neither generated comment answers an unanswered issue, even when posted as the user', async () => {
  const {client,raw,comments}=scenario();
  const input={issueKey:raw.key,now:NOW};
  const before=await buildContextCard(client,input);
  await postContextCard(client,input);
  const {revision}=await relayReview(client,raw.key,{plan});
  await relayReview(client,raw.key,{plan,revision},true);
  assert.equal(comments.length,2);
  const after=await buildContextCard(client,input);
  assert.deepEqual(after.card.signals,before.card.signals);
  const hint=after.card.signals.find(s=>s.id==='no-discussion');
  assert.match(hint.evidence,/excluding generated posts/);
  assert.doesNotMatch(hint.detail+hint.evidence,/no comments|comments: 0/i);
  comments.push({body:adf('Context Card — 0/100\nWe need a release owner.')});
  assert.equal(normalizeIssue(raw,{comments}).comments.length,1);
});

test('a generated full-score card also stays out of discussion evidence', async () => {
  const {client,raw,comments}=scenario();
  raw.fields=goodIssue().fields;
  await postContextCard(client,{issueKey:raw.key,now:NOW});
  assert.equal(normalizeIssue(raw,{comments}).comments.length,0);
});
