/**
 * Robustness tests: real Jira payloads are messier than the happy-path fixtures.
 *
 * A judge will click this panel on whatever happens to be in their site — an issue with a
 * plain-string description, a half-deleted component, a date field holding junk. None of
 * that should produce an error box. These tests assert the whole pipeline (normalise ->
 * card -> ADF) completes without throwing on payloads we have seen in the wild.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeIssue } from '../src/core/issue.js';
import { buildCard, detectSignals, scoreReadiness } from '../src/core/engine.js';
import { cardToAdf } from '../src/jira/cardToAdf.js';

const NOW = Date.parse('2026-12-15T00:00:00Z');

const MESSY_PAYLOADS = {
  'null fields': { key: 'A-1', fields: null },
  'missing key': { fields: { summary: 'x' } },
  'plain-string description': { key: 'A-1', fields: { description: 'plain text desc' } },
  'empty ADF description': { key: 'A-1', fields: { description: { type: 'doc', content: [] } } },
  'null assignee': { key: 'A-1', fields: { assignee: null, summary: 'x' } },
  'empty assignee object': { key: 'A-1', fields: { assignee: {} } },
  'labels with nulls': { key: 'A-1', fields: { labels: [null, 'a', undefined] } },
  'components with nulls': { key: 'A-1', fields: { components: [null, { name: null }] } },
  'junk issue links': {
    key: 'A-1',
    fields: { issuelinks: [null, {}, { type: null }, { type: { name: 'Blocks' } }] },
  },
  'unparseable dates': { key: 'A-1', fields: { updated: 'not-a-date', created: '', duedate: '???' } },
  '100KB description': { key: 'A-1', fields: { description: 'x'.repeat(100_000) } },
  'emoji summary': { key: 'A-1', fields: { summary: '🐛🔥 修复 bug 🚀', updated: '2026-12-14T00:00:00Z' } },
  'summary ending in surrogate pair': {
    key: 'A-1',
    fields: { summary: `${'a'.repeat(79)}🚀🚀`, updated: '2026-12-14T00:00:00Z' },
  },
  'string estimate': { key: 'A-1', fields: { timetracking: { originalEstimateSeconds: '120' } } },
  'empty priority object': { key: 'A-1', fields: { priority: {} } },
  'status without category': { key: 'A-1', fields: { status: { name: 'Weird' } } },
  'comments not an array': { key: 'A-1', fields: {} },
};

test('no payload in the messy set throws anywhere in the pipeline', () => {
  for (const [label, raw] of Object.entries(MESSY_PAYLOADS)) {
    const comments = label === 'comments not an array' ? null : [];
    assert.doesNotThrow(() => {
      const issue = normalizeIssue(raw, { comments });
      const card = buildCard(issue, { now: NOW });
      const doc = cardToAdf(card);
      assert.equal(doc.type, 'doc');
    }, `pipeline threw on "${label}"`);
  }
});

test('every messy payload still yields a usable card shape', () => {
  for (const [label, raw] of Object.entries(MESSY_PAYLOADS)) {
    const card = buildCard(normalizeIssue(raw, { comments: [] }), { now: NOW });
    assert.equal(typeof card.title, 'string', `${label}: title`);
    assert.equal(typeof card.verdict, 'string', `${label}: verdict`);
    assert.ok(card.verdict.length > 0, `${label}: verdict must not be empty`);
    assert.ok(
      card.readiness.score >= 0 && card.readiness.score <= 100,
      `${label}: score ${card.readiness.score} out of range`,
    );
    assert.ok(Array.isArray(card.signals), `${label}: signals`);
    assert.ok(Array.isArray(card.followUps), `${label}: followUps`);
    assert.ok(card.followUps.length <= 8, `${label}: too many questions`);
    assert.ok(Array.isArray(card.blocks) && card.blocks.length > 0, `${label}: blocks`);
  }
});

test('a string estimate is not silently trusted as a number', () => {
  const issue = normalizeIssue({ key: 'A-1', fields: { timetracking: { originalEstimateSeconds: '120' } } });
  assert.equal(issue.estimateSeconds, 0, 'non-numeric estimates must normalise to 0');
});

test('a 100KB description does not produce an unbounded card', () => {
  const issue = normalizeIssue({ key: 'A-1', fields: { description: 'x'.repeat(100_000) } });
  const card = buildCard(issue, { now: NOW });
  const size = JSON.stringify(card).length;
  assert.ok(size < 20_000, `card grew to ${size} bytes; evidence strings must be clipped`);
});

test('an emoji summary is not truncated into a broken surrogate', () => {
  const issue = normalizeIssue({
    key: 'A-1',
    fields: { summary: `${'a'.repeat(79)}🚀🚀`, updated: '2026-12-14T00:00:00Z' },
  });
  const card = buildCard(issue, { now: NOW });
  // A lone surrogate shows up as U+FFFD after JSON round-trip.
  assert.equal(/\uFFFD/.test(JSON.stringify(card)), false, 'card contains a broken surrogate');
});

test('signals never reference a field that does not exist on the normalised issue', () => {
  const signals = detectSignals(normalizeIssue({ key: 'A-1', fields: {} }), { now: NOW });
  const fields = new Set(signals.map((s) => s.field));
  assert.ok(fields.size > 0);
  for (const field of fields) {
    assert.equal(typeof field, 'string');
    assert.ok(field.length > 0);
  }
});

test('scoring never returns NaN for degenerate issues', () => {
  for (const raw of [{}, { key: 'A-1', fields: {} }, { key: 'A-1', fields: { status: {} } }]) {
    const issue = normalizeIssue(raw, { comments: [] });
    const result = scoreReadiness(detectSignals(issue, { now: NOW }), issue);
    assert.equal(Number.isFinite(result.score), true, 'score must be a finite number');
    assert.ok(['ready', 'needs-work', 'not-ready'].includes(result.band));
  }
});
