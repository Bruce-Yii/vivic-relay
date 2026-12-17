import test from 'node:test';
import assert from 'node:assert/strict';

import {
  UsageError,
  auditProjectReadiness,
  auditToText,
  buildContextCard,
  generateFollowUps,
  gapsToText,
  listContextGaps,
  postContextCard,
  questionsToText,
} from '../src/service.js';
import { JiraError } from '../src/jira/client.js';
import { cardToAdf } from '../src/jira/cardToAdf.js';
import { NOW, badIssue, goodIssue, jiraIssue } from './fixtures.js';

/** Minimal fake of the interface service.js depends on. */
function fakeClient({ issues = {}, projectIssues = [], failOn = null } = {}) {
  const calls = { comments: [], searched: [] };
  return {
    calls,
    async getIssue(key) {
      if (failOn === key) throw new JiraError(`Issue ${key} was not found, or you cannot see it.`, 404);
      const raw = issues[key];
      if (!raw) throw new JiraError(`Issue ${key} was not found, or you cannot see it.`, 404);
      return { raw, comments: [] };
    },
    async searchOpenIssues(projectKey, limit) {
      calls.searched.push({ projectKey, limit });
      return projectIssues.slice(0, limit);
    },
    async addComment(key, doc) {
      calls.comments.push({ key, doc });
      return '20001';
    },
  };
}

// -------------------------------------------------------------- happy paths

test('buildContextCard returns a card for a known issue', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': jiraIssue() } });
  const { card, issue } = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW });
  assert.equal(issue.key, 'PROJ-101');
  assert.equal(card.readiness.band, 'ready');
  assert.ok(card.verdict.length > 0);
});

test('buildContextCard accepts a browse URL and a lowercase key', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': jiraIssue() } });
  for (const input of [
    'proj-101',
    'https://example.atlassian.net/browse/PROJ-101',
    'PROJ-101?focus=comment',
  ]) {
    const { issue } = await buildContextCard(client, { issueKey: input, now: NOW });
    assert.equal(issue.key, 'PROJ-101', `failed for ${input}`);
  }
});

test('buildContextCard clamps the follow-up limit', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const one = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW, limit: 1 });
  const many = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW, limit: 100 });
  assert.equal(one.card.followUps.length, 1);
  assert.ok(many.card.followUps.length <= 8);
});

test('listContextGaps reports gaps with evidence', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const result = await listContextGaps(client, { issueKey: 'PROJ-101', now: NOW });
  assert.equal(result.issueKey, 'PROJ-101');
  assert.ok(result.gaps.length > 0);
  for (const gap of result.gaps) {
    assert.ok(gap.evidence);
    assert.ok(['blocker', 'risk', 'hint'].includes(gap.severity));
  }
});

test('generateFollowUps returns questions naming the field to fill', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const result = await generateFollowUps(client, { issueKey: 'PROJ-101', now: NOW, limit: 3 });
  assert.equal(result.questions.length, 3);
  for (const q of result.questions) {
    assert.ok(q.question.endsWith('?'), `question should be a question: ${q.question}`);
    assert.ok(q.field);
  }
});

test('postContextCard posts valid ADF and reports the comment id', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const result = await postContextCard(client, { issueKey: 'PROJ-101', now: NOW });
  assert.equal(result.commentId, '20001');
  assert.equal(client.calls.comments.length, 1);
  const posted = client.calls.comments[0];
  assert.equal(posted.key, 'PROJ-101');
  assert.equal(posted.doc.type, 'doc');
  assert.equal(posted.doc.version, 1);
  assert.ok(Array.isArray(posted.doc.content) && posted.doc.content.length > 3);
});

test('auditProjectReadiness orders worst first and aggregates', async () => {
  const client = fakeClient({
    projectIssues: [
      { ...goodIssue(), key: 'PROJ-1' },
      { ...badIssue(), key: 'PROJ-2' },
      { ...jiraIssue(), key: 'PROJ-3', fields: { ...jiraIssue().fields, assignee: null } },
    ],
  });
  const result = await auditProjectReadiness(client, { projectKey: 'proj', now: NOW });
  assert.equal(result.projectKey, 'PROJ');
  assert.equal(result.scanned, 3);
  assert.equal(result.worst[0].key, 'PROJ-2');
  assert.ok(result.averageReadiness >= 0 && result.averageReadiness <= 100);
  assert.equal(result.unowned, 2);
});

test('auditProjectReadiness respects the scan limit', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ ...goodIssue(), key: `PROJ-${i + 1}` }));
  const client = fakeClient({ projectIssues: many });
  const result = await auditProjectReadiness(client, { projectKey: 'PROJ', limit: 5, now: NOW });
  assert.equal(result.scanned, 5);
  assert.deepEqual(client.calls.searched, [{ projectKey: 'PROJ', limit: 5 }]);
});

test('auditing an empty project degrades gracefully', async () => {
  const client = fakeClient({ projectIssues: [] });
  const result = await auditProjectReadiness(client, { projectKey: 'PROJ', now: NOW });
  assert.equal(result.scanned, 0);
  assert.equal(result.averageReadiness, null);
  assert.match(auditToText(result), /No open issues/);
});

// ----------------------------------------------------------------- failures

test('an invalid issue key is rejected before any Jira call', async () => {
  const client = fakeClient({ issues: {} });
  await assert.rejects(
    () => buildContextCard(client, { issueKey: 'not a key' }),
    (error) => error instanceof UsageError,
  );
});

test('a missing issue surfaces a 404 JiraError', async () => {
  const client = fakeClient({ issues: {}, failOn: 'PROJ-999' });
  await assert.rejects(
    () => buildContextCard(client, { issueKey: 'PROJ-999' }),
    (error) => error instanceof JiraError && error.status === 404,
  );
});

test('an empty issue key is a usage error, not a crash', async () => {
  await assert.rejects(() => listContextGaps(fakeClient(), {}), UsageError);
  await assert.rejects(() => generateFollowUps(fakeClient(), { issueKey: null }), UsageError);
  await assert.rejects(() => postContextCard(fakeClient(), { issueKey: '' }), UsageError);
  await assert.rejects(() => auditProjectReadiness(fakeClient(), {}), UsageError);
});

// ------------------------------------------------------------ text adapters

test('text adapters are non-empty and mention the issue key', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const gaps = await listContextGaps(client, { issueKey: 'PROJ-101', now: NOW });
  const questions = await generateFollowUps(client, { issueKey: 'PROJ-101', now: NOW });
  assert.match(gapsToText(gaps), /PROJ-101/);
  assert.match(questionsToText(questions), /PROJ-101/);
});

test('text adapters speak plainly when there is nothing to report', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': goodIssue() } });
  const gaps = await listContextGaps(client, { issueKey: 'PROJ-101', now: NOW });
  assert.match(gapsToText(gaps), /no context gaps/);
  const questions = await generateFollowUps(client, { issueKey: 'PROJ-101', now: NOW });
  assert.match(questionsToText(questions), /needs no follow-up/);
});

// ------------------------------------------------------------------- ADF out

test('cardToAdf emits a well-formed document for a broken issue', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': badIssue() } });
  const { card } = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW });
  const doc = cardToAdf(card);
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  // Every node must carry a recognised type; Jira rejects the whole comment otherwise.
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.type) assert.equal(typeof node.type, 'string');
    if (node.type === 'text') assert.equal(typeof node.text, 'string');
    if (node.content) walk(node.content);
  };
  walk(doc.content);
  assert.ok(JSON.stringify(doc).length > 300);
});

test('cardToAdf marks a clean issue as a success panel instead of an empty list', async () => {
  const client = fakeClient({ issues: { 'PROJ-101': goodIssue() } });
  const { card } = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW });
  const doc = cardToAdf(card);
  const json = JSON.stringify(doc);
  assert.match(json, /"panelType":"success"/);
});

// ------------------------------------------------- ADF validity across edge cases

/**
 * Jira rejects the whole comment if any node is malformed, so walk the tree and assert
 * the invariants Atlassian documents: no empty text nodes, heading levels 1..6, panels
 * carry a panelType, and no container with an empty content array.
 */
function assertValidAdf(doc, label) {
  const CONTAINERS = new Set([
    'paragraph',
    'heading',
    'panel',
    'bulletList',
    'orderedList',
    'listItem',
    'blockquote',
  ]);

  const walk = (node, path) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((child, i) => walk(child, `${path}[${i}]`));
      return;
    }
    if (node.type === 'text') {
      assert.equal(
        typeof node.text === 'string' && node.text.length > 0,
        true,
        `${label}: empty text node at ${path}`,
      );
    }
    if (node.type === 'heading') {
      const level = node.attrs?.level;
      assert.ok(level >= 1 && level <= 6, `${label}: heading level ${level} at ${path}`);
    }
    if (node.type === 'panel') {
      assert.ok(node.attrs?.panelType, `${label}: panel without panelType at ${path}`);
    }
    if (CONTAINERS.has(node.type)) {
      assert.ok(
        Array.isArray(node.content) && node.content.length > 0,
        `${label}: ${node.type} with empty content at ${path}`,
      );
    }
    if (node.content) walk(node.content, `${path}/${node.type}`);
  };

  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  walk(doc.content, label);
}

test('ADF stays valid for an entirely empty issue payload', async () => {
  const client = fakeClient({ issues: { 'PROJ-1': { id: '1', key: 'PROJ-1', fields: {} } } });
  const { card } = await buildContextCard(client, { issueKey: 'PROJ-1', now: NOW });
  assertValidAdf(cardToAdf(card), 'empty payload');
});

test('ADF stays valid when the summary is empty', async () => {
  const client = fakeClient({ issues: { 'PROJ-1': { id: '1', key: 'PROJ-1', fields: { summary: '' } } } });
  const { card } = await buildContextCard(client, { issueKey: 'PROJ-1', now: NOW });
  assertValidAdf(cardToAdf(card), 'empty summary');
});

test('ADF stays valid with a very long summary', async () => {
  const long = 'a'.repeat(500);
  const client = fakeClient({
    issues: { 'PROJ-1': { id: '1', key: 'PROJ-1', fields: { summary: long } } },
  });
  const { card } = await buildContextCard(client, { issueKey: 'PROJ-1', now: NOW });
  assertValidAdf(cardToAdf(card), 'long summary');
});

test('ADF stays valid for both reference fixtures', async () => {
  for (const [label, fixture] of [
    ['bad', badIssue()],
    ['good', goodIssue()],
  ]) {
    const client = fakeClient({ issues: { 'PROJ-101': fixture } });
    const { card } = await buildContextCard(client, { issueKey: 'PROJ-101', now: NOW });
    assertValidAdf(cardToAdf(card), label);
  }
});
