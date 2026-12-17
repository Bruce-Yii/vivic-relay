/**
 * N1–N3 — the differentiation claims must stay true to the product.
 *
 * The Innovation criterion asks whether the project "differs from existing concepts", and
 * the submission answers with specific claims. A claim that the code no longer supports is
 * worse than no claim: a judge who installs the app and finds the opposite concludes the
 * write-up was invented, which costs more than the point the claim was meant to earn.
 *
 * Two failures are worth pinning. The first is naming the wrong competitors — the draft said
 * the app differs from "a required field, a template, or a ticket linter", which understates
 * a Marketplace that already ships deterministic 0-100 issue scoring (see
 * docs/DIFFERENTIATION.md). The second is an absolute claim that a single click disproves:
 * "the only thing that moves a card is the calendar" is false, because the comment count
 * moves it too.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SEVERITY_WEIGHT, detectSignals } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { adf } from './fixtures.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// LF-normalised. The `\n\n` and `\n` anchors used below do not match a CRLF checkout, and
// two of these tests failed on a clean Windows clone for exactly that reason.
const readLf = (name) => readFileSync(join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
const submission = readLf('SUBMISSION.md');
// A fixed clock, not the wall clock. `Date.now()` makes a suite time-dependent: the engine
// reports `stale` 14 days after an issue's `updated` field, so a test written against a
// 2026-12-16 fixture would start failing two weeks later with no code change.
const NOW = Date.parse('2026-12-16T12:00:00.000Z');

// ---------------------------------------------------------------------------- N1

test('N1: the submission names the real competitors, not a strawman', () => {
  // The earlier draft argued against "a required field, a template, or a ticket linter".
  // Marketplace apps already ship deterministic 0-100 scoring with findings, so that
  // framing collapses the moment a judge searches. See docs/DIFFERENTIATION.md.
  assert.equal(
    /what this does that a required field, a template, or a ticket linter does not/i.test(submission),
    false,
    'the submission still argues against a strawman; name the real competitors',
  );

  const different = /## Why this is different([\s\S]*?)## How we built it/.exec(submission)?.[1] ?? '';
  assert.ok(different.length > 200, 'the differentiation section must still exist');
  assert.match(
    different,
    /already exist|already ships|already give|not the difference/i,
    'the section must acknowledge that issue-quality scoring already exists',
  );
});

test('N1: the "decision, not a percentage" claim matches the severity weights', () => {
  // The claim is that the weights follow "can this be started", so ownership outranks an
  // estimate. If someone flattened the weights, the claim would become false.
  assert.equal(SEVERITY_WEIGHT.blocker, 22);
  assert.equal(SEVERITY_WEIGHT.risk, 11);
  assert.equal(SEVERITY_WEIGHT.hint, 4);

  const noOwner = normalizeIssue({ id: '1', key: 'P-1', fields: { summary: 'Fix bug', assignee: null } });
  const noEstimate = normalizeIssue({
    id: '1',
    key: 'P-2',
    fields: { summary: 'Fix bug', assignee: { displayName: 'D' }, timetracking: {} },
  });

  const ownerGap = detectSignals(noOwner, { now: NOW }).find((s) => s.id === 'missing-assignee');
  const estimateGap = detectSignals(noEstimate, { now: NOW }).find((s) => s.id === 'no-estimate');

  assert.equal(ownerGap?.severity, 'blocker', 'no owner must be a blocker — nobody can start it');
  assert.equal(estimateGap?.severity, 'hint', 'no estimate must stay a hint — a team that does not estimate is not blocked');
  assert.ok(
    SEVERITY_WEIGHT[ownerGap.severity] > SEVERITY_WEIGHT[estimateGap.severity],
    'the claim depends on ownership costing more than a missing estimate',
  );
});

test('N1: the "question, not recommendation" claim is backed by follow-ups that name a field', () => {
  const different = /## Why this is different([\s\S]*?)## How we built it/.exec(submission)?.[1] ?? '';
  assert.match(different, /question that closes it|question says/i);

  // Every follow-up must name the Jira field it fills, or the claim is empty.
  const issue = normalizeIssue({
    id: '1',
    key: 'P-3',
    fields: { summary: 'Fix bug', description: null, assignee: null, labels: [], components: [], timetracking: {} },
  });
  const signals = detectSignals(issue, { now: NOW });
  for (const signal of signals) {
    if (!signal.question) continue;
    assert.ok(
      typeof signal.field === 'string' && signal.field.length > 0,
      `the question "${signal.question}" does not name the field it fills`,
    );
  }
});

// ---------------------------------------------------------------------------- N2

test('N2: the three-surface claim is backed by the manifest modules', () => {
  const manifest = readLf('manifest.yml');

  for (const module of ['jira:issuePanel', 'rovo:agent', 'rovo:skill', 'rovo:mcp']) {
    assert.match(manifest, new RegExp(module.replace(':', '\\:')), `manifest must declare ${module}`);
  }

  const different = /## Why this is different([\s\S]*?)## How we built it/.exec(submission)?.[1] ?? '';
  assert.match(different, /Rovo agent|MCP/, 'the section must mention the agent and MCP surfaces');
});

test('N2: the four-block card claim matches what buildCard emits', async () => {
  const { buildCard } = await import('../src/core/engine.js');
  const card = buildCard(
    normalizeIssue({ id: '1', key: 'P-4', fields: { summary: 'Fix bug', assignee: null } }),
    { now: NOW },
  );

  assert.ok(card.blocks.length <= 4, `the card has ${card.blocks.length} blocks, the claim says four`);
  assert.ok(card.title.length <= 40, `the title is ${card.title.length} characters, the base caps it at 40`);
  assert.match(submission, /capped at four|typed blocks/);
});

// ---------------------------------------------------------------------------- N3

test('N3: the "no language model" claim is enforced by a test on egress', () => {
  assert.match(submission, /zero external\s+egress/i);
  assert.match(submission, /a test asserts it/i);

  const manifest = readLf('manifest.yml');
  const egress = /external:\s*\n\s*fetch:\s*\n\s*backend:\s*(\[\]|\[\s*\])/.test(manifest);
  assert.ok(egress, 'the manifest must declare an empty backend fetch list, or the claim is false');

  // And no LLM SDK may appear anywhere in the runtime code.
  const runtime = ['src/index.js', 'src/service.js', 'src/core/engine.js', 'src/core/issue.js', 'src/core/adf.js']
    .map((f) => readLf(f))
    .join('\n');
  assert.equal(/openai|anthropic|@forge\/llm|langchain/i.test(runtime), false, 'runtime code must not call a model');
});

// ------------------------------------------------- the claim a single click disproves

test('the submission does not claim the calendar is the only thing that moves a card', () => {
  // `no-discussion` fires only when an issue has zero comments, so posting the card as a
  // comment clears that hint and raises the score. A judge who clicks "Post as comment" and
  // refreshes sees the number change, which made the old sentence demonstrably false.
  assert.equal(
    /the only thing that moves a card is the calendar/i.test(submission),
    false,
    'the comment count also moves a card — say so, or a single click disproves the claim',
  );

  const withComments = normalizeIssue(
    { id: '1', key: 'P-5', fields: { summary: 'Fix bug', priority: { name: 'Highest' } } },
    {
      comments: [{ id: '1', author: { displayName: 'D' }, body: adf('a comment') }],
    },
  );
  const without = normalizeIssue({ id: '1', key: 'P-5', fields: { summary: 'Fix bug', priority: { name: 'Highest' } } });

  const before = detectSignals(without, { now: NOW }).some((s) => s.id === 'no-discussion');
  const after = detectSignals(withComments, { now: NOW }).some((s) => s.id === 'no-discussion');

  assert.equal(before, true, 'an uncommented urgent issue is flagged as undiscussed');
  assert.equal(after, false, 'one comment clears the hint — so posting the card does move the score');
});

test('the submission says plainly what does move a card', () => {
  // `\n\n` is an LF-only paragraph break; on a CRLF checkout the match silently returns
  // null and the assertion reports a missing sentence rather than the real cause.
  const match = /Two things do move a card([\s\S]{0,400}?)\n\n/.exec(submission);
  assert.ok(match, 'the submission must state what moves a card');
  assert.match(match[1], /calendar/i, 'the calendar must be named');
  assert.match(match[1], /comment/i, 'the comment count must be named');
});
