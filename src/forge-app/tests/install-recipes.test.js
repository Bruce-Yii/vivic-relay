/**
 * The judge's recipes in INSTALL.md must actually produce the scores the guide promises.
 *
 * The guide says its numbers are reproducible rather than illustrative, so a recipe that
 * yields a different score is a broken instruction, not a rounding difference. An earlier
 * version told judges to expect 0/100 from an issue with no blocking link (it scores 22)
 * and 100/100 from a bare Given/When/Then block (it scores 96 or 89). Judges following it
 * would conclude the documentation was invented.
 *
 * These tests build exactly the fields the guide tells a judge to set, and assert the
 * score the guide quotes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { adf } from './fixtures.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// A fixed clock, not the wall clock. These recipes are dated 2026-12-16 and the engine
// reports `stale` 14 days later, so `Date.now()` would turn the 100/100 recipe into 89 from
// 2026-12-30 — the guide would then promise a score the engine no longer gives, with no code
// change anywhere.
const NOW = Date.parse('2026-12-16T12:00:00.000Z');

/** An issue with only the fields a judge would set by hand. */
const issue = (fields) =>
  normalizeIssue({
    id: '1',
    key: 'JUDGE-1',
    fields: {
      summary: 'Fix bug',
      description: null,
      assignee: null,
      priority: { name: 'Medium' },
      status: { name: 'To Do', statusCategory: { key: 'new' } },
      labels: [],
      components: [],
      timetracking: {},
      created: '2026-12-16T00:00:00.000+0000',
      updated: '2026-12-16T00:00:00.000+0000',
      ...fields,
    },
  });

const card = (fields) => buildCard(issue(fields), { now: NOW });
const titles = (c) => c.signals.map((s) => s.title);

test('the 0/100 recipe in INSTALL.md really produces 0/100', () => {
  const c = card({
    priority: { name: 'Highest' },
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        direction: 'inward',
        inwardIssue: {
          key: 'JUDGE-2',
          fields: { summary: 'Upgrade payment SDK', status: { name: 'To Do', statusCategory: { key: 'new' } } },
        },
      },
    ],
  });

  assert.equal(c.readiness.score, 0, `the guide promises 0/100, the engine gives ${c.readiness.score}`);
  assert.deepEqual(c.readiness.blockers, 3);
  for (const expected of ['No owner', 'No description', 'Blocked by 1 unfinished issue', 'Summary does not name the work']) {
    assert.ok(titles(c).includes(expected), `the guide promises "${expected}", got: ${titles(c).join(' | ')}`);
  }
});

test('the guide still tells the judge to add the blocking link that 0/100 depends on', () => {
  // The recipe is only reproducible if every step is present. Dropping the link step
  // leaves a judge with a 22/100 issue while the guide promises 0 — and nothing else in
  // the suite would notice, because the recipe test builds its own payload.
  const guide = readFileSync(join(ROOT, 'INSTALL.md'), 'utf8').replace(/\r\n/g, '\n');
  const section = /### Try it on an issue with known problems[\s\S]*?### Post the card/.exec(guide)?.[0] ?? '';

  assert.match(
    section,
    /is blocked by/i,
    'INSTALL.md must tell the judge to link the issue as "is blocked by" — without it the recipe scores 22, not 0',
  );
  assert.match(section, /\*\*0\/100\*\*/, 'the section should still promise 0/100');
});

test('INSTALL.md no longer promises a gap the recipe cannot produce', () => {
  // "No acceptance criteria" lives in the else-branch of the empty-description check, so
  // it is structurally impossible on the 0/100 recipe. The guide used to list it anyway.
  //
  // Only the italic run on the line that says what the panel "should ... list" is a claim
  // about output; other italics on that step are UI paths like "More → Link → Blocks".
  // The claim spans two source lines, so match from "should score" to the end of the
  // sentence rather than a single line.
  const guide = readFileSync(join(ROOT, 'INSTALL.md'), 'utf8').replace(/\r\n/g, '\n');
  const line = /should score \*\*0\/100\*\* and list([\s\S]*?)\./.exec(guide)?.[1] ?? '';
  assert.ok(line, 'INSTALL.md should still state what the 0/100 recipe lists');

  const c = card({
    priority: { name: 'Highest' },
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        direction: 'inward',
        inwardIssue: { key: 'JUDGE-2', fields: { status: { name: 'To Do', statusCategory: { key: 'new' } } } },
      },
    ],
  });

  // Single-asterisk italics only: `**0/100**` is bold, and a naive `\*([^*]+)\*` matches
  // inside it too, which would make the test demand a gap literally titled "0/100".
  const claimed = [...line.matchAll(/(?<!\*)\*(?!\*)([^*]+)\*(?!\*)/g)].map((m) => m[1]);
  assert.ok(claimed.length >= 3, `expected the guide to name the gaps, found: ${claimed.join(' | ')}`);
  for (const title of claimed) {
    assert.ok(
      titles(c).includes(title),
      `INSTALL.md tells the judge the panel will list "${title}", but this recipe produces: ${titles(c).join(' | ')}`,
    );
  }
});

test('the 100/100 recipe in INSTALL.md really produces 100/100', () => {
  const description = [
    'Given a user is on the enterprise checkout page',
    'When they submit an order with a saved card',
    'Then the order is confirmed and a receipt is shown',
    '',
    'We need this because enterprise customers abandon carts on Safari 17, so that the',
    'checkout funnel recovers the revenue this regression is costing every week.',
  ].join('\n');

  const c = card({
    summary: 'Restore Safari 17 checkout for enterprise carts',
    assignee: { displayName: 'Dana Whitfield' },
    description: adf(description),
    labels: ['checkout'],
    timetracking: { originalEstimateSeconds: 7200 },
  });

  assert.equal(c.readiness.score, 100, `the guide promises 100/100, the engine gives ${c.readiness.score}`);
  assert.equal(c.signals.length, 0, `a 100/100 issue must have no gaps, got: ${titles(c).join(' | ')}`);
});

test('the guide explains the two ways a "complete" issue misses 100', () => {
  // Each of these is a real trap the guide now names. If the engine stops producing them
  // the guide's explanation becomes wrong, so pin the numbers.
  const gwtOnly = 'Given a user is on the enterprise checkout page\nWhen they submit an order\nThen the order is confirmed';
  const full = [
    'Given a user is on the enterprise checkout page',
    'When they submit an order with a saved card',
    'Then the order is confirmed and a receipt is shown',
    '',
    'We need this because enterprise customers abandon carts on Safari 17, so that the',
    'checkout funnel recovers the revenue this regression is costing every week.',
  ].join('\n');

  const base = {
    summary: 'Restore Safari 17 checkout for enterprise carts',
    assignee: { displayName: 'Dana Whitfield' },
    labels: ['checkout'],
    timetracking: { originalEstimateSeconds: 7200 },
  };

  const noReason = card({ ...base, description: adf(`${gwtOnly} for every supported card type in the account.`) });
  assert.equal(noReason.readiness.score, 96, 'a GWT block with no stated reason should score 96');
  assert.ok(titles(noReason).includes('No stated reason'));

  const tooShort = card({ ...base, description: adf('Given x\nWhen y\nThen z') });
  assert.equal(tooShort.readiness.score, 89, 'a short GWT block should score 89');
  assert.ok(titles(tooShort).includes('Description is too thin to start from'));

  const noDueDate = card({ ...base, priority: { name: 'Highest' }, description: adf(full) });
  assert.equal(noDueDate.readiness.score, 89, 'Highest priority with no due date should score 89');
  assert.ok(titles(noDueDate).includes('High priority with no date'));
});

test('the guide explains why a missing blocker link scores 22', () => {
  const c = card({ priority: { name: 'Highest' } });
  assert.equal(c.readiness.score, 22, 'no blocking link means two blockers, not three');
  assert.equal(c.readiness.blockers, 2);
});

test('INSTALL.md does not promise an installation link that does not exist', () => {
  // The guide used to describe a "panel-only build" with its own installation link for
  // sites without Rovo. Only one app and one link were ever published, so a judge on such
  // a site was told to use something that did not exist. The honest text says the app
  // cannot be installed without Rovo and why.
  const guide = readFileSync(join(ROOT, 'INSTALL.md'), 'utf8').replace(/\r\n/g, '\n');
  const submission = readFileSync(join(ROOT, 'SUBMISSION.md'), 'utf8').replace(/\r\n/g, '\n');

  const links = [...submission.matchAll(/https:\/\/developer\.atlassian\.com\/console\/install\/[^\s|]+/g)];
  assert.equal(links.length, 1, `expected exactly one installation link, found ${links.length}`);

  assert.equal(/panel[- ]only (build|link)/i.test(guide), false, 'INSTALL.md still promises a panel-only build');
  assert.equal(/two (builds|installation links)/i.test(guide), false, 'INSTALL.md still promises two builds');
  assert.match(guide, /One build, one installation link/i);
  assert.match(guide, /cannot install this app/i, 'the guide must say plainly what happens without Rovo');
});
