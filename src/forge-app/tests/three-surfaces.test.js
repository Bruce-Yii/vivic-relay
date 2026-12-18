/**
 * T6 — the three surfaces must be one engine, not three implementations.
 *
 * The app ships the same logic in three places: the Jira issue panel, the Rovo agent, and
 * the MCP tools. A judge who opens the panel and then asks the agent about the same issue
 * must get the same answer; a panel that says 66 while the agent says 52 reads as a
 * fabricated demo, and it is the kind of divergence that only shows up when someone
 * compares two screens side by side.
 *
 * The audit path is the one that used to drift: it normalised every issue with
 * `comments: []`, so the `Urgent but undiscussed` hint fired for an issue with twelve
 * comments and the project audit disagreed with the panel on the same key.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createJiraClient } from '../src/jira/client.js';
import {
  auditProjectReadiness,
  buildContextCard,
  generateFollowUps,
  listContextGaps,
} from '../src/service.js';
import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';

const NOW = Date.parse('2026-12-16T12:00:00.000Z');

/** A Jira payload with a realistic comment thread. */
const issuePayload = (overrides = {}) => ({
  id: '1',
  key: 'SAME-1',
  fields: {
    summary: 'Add retry to the webhook delivery worker',
    description: {
      type: 'doc',
      version: 1,
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The worker drops deliveries when the endpoint is briefly unavailable.' }] }],
    },
    assignee: { displayName: 'Dana Whitfield' },
    priority: { name: 'Highest' },
    status: { name: 'To Do', statusCategory: { key: 'new' } },
    issuetype: { name: 'Task', subtask: false },
    labels: ['webhooks'],
    components: [],
    duedate: null,
    timetracking: {},
    created: '2026-12-16T00:00:00.000+0000',
    updated: '2026-12-16T00:00:00.000+0000',
    issuelinks: [],
    ...overrides,
  },
});

const COMMENTS = Array.from({ length: 12 }, (_, i) => ({
  id: String(1000 + i),
  author: { displayName: `Person ${i}` },
  created: '2026-12-16T01:00:00.000+0000',
  body: { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: `comment ${i}` }] }] },
}));

/** A client that serves one issue and one project search from the same payload. */
function clientFor(payload, { comments = COMMENTS } = {}) {
  return createJiraClient({
    route: (s) => s,
    requestJira: async (r) => {
      const url = String(r);
      if (url.includes('/search/jql')) {
        return {
          ok: true,
          status: 200,
          // Jira returns comments on a search as `fields.comment.comments`.
          json: async () => ({ issues: [{ ...payload, fields: { ...payload.fields, comment: { comments } } }], isLast: true }),
          text: async () => '',
        };
      }
      if (url.includes('/comment')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ comments }),
          text: async () => '',
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => payload,
        text: async () => '',
      };
    },
  });
}

test('T6: the panel and the gaps action agree on the same issue', async () => {
  const client = clientFor(issuePayload());

  const { card } = await buildContextCard(client, { issueKey: 'SAME-1', now: NOW });
  const gaps = await listContextGaps(client, { issueKey: 'SAME-1', now: NOW });

  assert.equal(gaps.readiness.score, card.readiness.score, 'the two surfaces disagree on the score');
  assert.equal(gaps.readiness.band, card.readiness.band);
  assert.equal(gaps.readiness.blockers, card.readiness.blockers);
  assert.equal(gaps.readiness.risks, card.readiness.risks);
  assert.equal(gaps.readiness.hints, card.readiness.hints);
  assert.equal(gaps.gaps.length, card.signals.length, 'the gap lists must be the same length');
  assert.deepEqual(
    gaps.gaps.map((g) => g.gap),
    card.signals.map((s) => s.title),
    'the gap lists must name the same gaps in the same order',
  );
});

test('T6: the follow-up questions come from the same signals', async () => {
  const client = clientFor(issuePayload());

  const { card } = await buildContextCard(client, { issueKey: 'SAME-1', now: NOW });
  const questions = await generateFollowUps(client, { issueKey: 'SAME-1', limit: 8, now: NOW });

  assert.equal(questions.questions.length, card.followUps.length);
  assert.deepEqual(
    questions.questions.map((q) => q.question),
    card.followUps.map((q) => q.question),
  );
});

test('T6: the project audit scores an issue exactly as the panel does', async () => {
  // The regression: audit normalised with `comments: []`, so an issue with twelve comments
  // was reported as "Urgent but undiscussed" and scored four points lower than the panel.
  const payload = issuePayload();
  const client = clientFor(payload);

  const { card } = await buildContextCard(client, { issueKey: 'SAME-1', now: NOW });
  const audit = await auditProjectReadiness(client, { projectKey: 'SAME', now: NOW });

  const row = audit.worst.find((r) => r.key === 'SAME-1');
  assert.ok(row, 'the audited issue must appear in the worst list');

  assert.equal(
    row.readiness.score,
    card.readiness.score,
    `the audit says ${row.readiness.score} but the panel says ${card.readiness.score} for the same issue`,
  );
  assert.equal(row.readiness.band, card.readiness.band);
  assert.equal(
    row.topGap,
    card.signals[0]?.title ?? null,
    'the audit must name the same top gap as the panel',
  );
});

test('T6: an issue with comments is never reported as undiscussed by the audit', async () => {
  const client = clientFor(issuePayload());
  const audit = await auditProjectReadiness(client, { projectKey: 'SAME', now: NOW });
  const row = audit.worst.find((r) => r.key === 'SAME-1');

  assert.equal(
    row.topGap === 'Urgency needs clarification',
    false,
    'an issue with twelve comments must not be flagged as having no discussion',
  );
});

test('T6: the engine called directly matches what the service returns', async () => {
  // The three surfaces are only the same engine if the service layer does not quietly
  // re-derive anything. This pins the service output to the pure engine output.
  const payload = issuePayload();
  const client = clientFor(payload);

  const { card } = await buildContextCard(client, { issueKey: 'SAME-1', now: NOW });
  const direct = buildCard(normalizeIssue(payload, { comments: COMMENTS }), { now: NOW });

  assert.equal(card.readiness.score, direct.readiness.score);
  assert.deepEqual(card.signals.map((s) => s.id), direct.signals.map((s) => s.id));
  assert.equal(card.verdict, direct.verdict);
});
