import test from 'node:test';
import assert from 'node:assert/strict';

import { adfToText, countChecklistItems, countMediaNodes } from '../src/core/adf.js';
import {
  isBlockingLink,
  normalizeIssue,
  resolveIssueKey,
  resolveProjectKey,
} from '../src/core/issue.js';
import {
  SEVERITY_WEIGHT,
  applicableSignals,
  buildCard,
  buildFollowUps,
  cardToText,
  detectSignals,
  scoreReadiness,
  verdictLine,
} from '../src/core/engine.js';
import { NOW, adf, badIssue, goodIssue, jiraIssue } from './fixtures.js';

// ---------------------------------------------------------------- ADF reading

test('adfToText flattens paragraphs and keeps the words', () => {
  const text = adfToText(adf('first line\nsecond line'));
  assert.equal(text, 'first line\nsecond line');
});

test('adfToText reads mentions and task items', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Dana' } }] },
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'write test' }] },
          { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'ship it' }] },
        ],
      },
    ],
  };
  const text = adfToText(doc);
  assert.match(text, /@Dana/);
  assert.match(text, /\[x\] write test/);
  assert.match(text, /\[ \] ship it/);
});

test('adfToText never throws on junk', () => {
  for (const value of [null, undefined, '', 0, [], {}, { type: 'doc' }]) {
    assert.doesNotThrow(() => adfToText(value));
  }
});

test('countChecklistItems reads ADF task lists', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { state: 'TODO' }, content: [] }] },
    ],
  };
  assert.deepEqual(countChecklistItems(doc, adfToText(doc)), { done: 0, total: 1 });
});

test('countChecklistItems reads hand-written markdown boxes', () => {
  const text = '- [x] done thing\n- [ ] todo thing\n- [ ] another';
  assert.deepEqual(countChecklistItems(null, text), { done: 1, total: 3 });
});

test('countChecklistItems does not double-count ADF items via their rendered text', () => {
  // Regression: adfToText renders task items as "[x] ", so counting both the tree and the
  // rendered text inflated the total and invented an unchecked item on every checklist.
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'a' }] },
          { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'b' }] },
        ],
      },
    ],
  };
  assert.deepEqual(countChecklistItems(doc, adfToText(doc)), { done: 1, total: 2 });

  const allDone = {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [] },
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [] },
        ],
      },
    ],
  };
  assert.deepEqual(countChecklistItems(allDone, adfToText(allDone)), { done: 2, total: 2 });
});

test('a fully checked ADF checklist raises no unchecked-items signal', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'a' }] },
        ],
      },
    ],
  };
  const issue = normalizeIssue(jiraIssue({ description: doc }));
  assert.deepEqual(issue.checklist, { done: 1, total: 1 });
  assert.equal(ids(issue).includes('unresolved-checklist'), false);
});

// ------------------------------------------------------------- key resolution

test('resolveIssueKey accepts keys, lowercase keys and browse URLs', () => {
  assert.equal(resolveIssueKey('PROJ-12'), 'PROJ-12');
  assert.equal(resolveIssueKey('proj-12'), 'PROJ-12');
  assert.equal(resolveIssueKey('https://example.atlassian.net/browse/PROJ-12'), 'PROJ-12');
  assert.equal(
    resolveIssueKey('https://example.atlassian.net/browse/PROJ-12?focus=comment'),
    'PROJ-12',
  );
});

test('resolveIssueKey rejects non-keys instead of guessing', () => {
  for (const bad of ['', null, 'PROJ', 'PROJ-', '-12', 'hello world', 'PROJ-12x']) {
    assert.equal(resolveIssueKey(bad), null, `expected null for ${JSON.stringify(bad)}`);
  }
});

test('resolveProjectKey accepts bare keys and project URLs', () => {
  assert.equal(resolveProjectKey('proj'), 'PROJ');
  assert.equal(resolveProjectKey('https://example.atlassian.net/projects/PROJ/issues'), 'PROJ');
  assert.equal(resolveProjectKey('has space'), null);
});

// ------------------------------------------------------------ normalisation

test('normalizeIssue lifts the REST payload into the flat shape', () => {
  const issue = normalizeIssue(jiraIssue());
  assert.equal(issue.key, 'PROJ-101');
  assert.equal(issue.assignee.displayName, 'Dana Whitfield');
  assert.equal(issue.priority, 'High');
  assert.deepEqual(issue.labels, ['checkout', 'safari']);
  assert.equal(issue.estimateSeconds, 14400);
  assert.match(issue.descriptionText, /Given a user has items in the cart/);
  assert.equal(issue.hasAcceptanceMarker, true);
});

test('normalizeIssue tolerates an empty Jira payload', () => {
  const issue = normalizeIssue({});
  assert.equal(issue.key, '');
  assert.equal(issue.assignee, null);
  assert.equal(issue.descriptionText, '');
  assert.deepEqual(issue.links, []);
});

test('normalizeIssue reads both directions of an issue link', () => {
  const issue = normalizeIssue(
    jiraIssue({
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          outwardIssue: {
            key: 'proj-9',
            fields: {
              summary: 'Other',
              status: { name: 'Done', statusCategory: { key: 'done' } },
            },
          },
        },
        {
          type: { name: 'Relates' },
          inwardIssue: {
            key: 'PROJ-3',
            fields: {
              summary: 'Related',
              status: { name: 'To Do', statusCategory: { key: 'new' } },
            },
          },
        },
      ],
    }),
  );
  assert.equal(issue.links.length, 2);
  assert.equal(issue.links[0].key, 'PROJ-9');
  assert.equal(issue.links[0].direction, 'outward');
  assert.equal(issue.links[1].key, 'PROJ-3');
  assert.equal(issue.links[1].direction, 'inward');
});

test('isBlockingLink only counts inward links', () => {
  // Inward: this issue IS blocked by the linked one.
  assert.equal(
    isBlockingLink({ type: 'Blocks', typeInward: 'is blocked by', direction: 'inward' }),
    true,
  );
  // Outward: this issue BLOCKS the linked one — it is not blocked itself.
  assert.equal(
    isBlockingLink({ type: 'Blocks', typeInward: 'is blocked by', direction: 'outward' }),
    false,
  );
  assert.equal(
    isBlockingLink({ type: 'Relates', typeInward: 'relates to', direction: 'inward' }),
    false,
  );
});

test('normalizeIssue sorts comments oldest first', () => {
  const issue = normalizeIssue(jiraIssue(), {
    comments: [
      { id: '2', author: { displayName: 'B' }, created: '2026-12-12T10:00:00Z', body: adf('second') },
      { id: '1', author: { displayName: 'A' }, created: '2026-12-11T10:00:00Z', body: adf('first') },
    ],
  });
  assert.deepEqual(issue.comments.map((c) => c.id), ['1', '2']);
});

// ------------------------------------------------------------------ signals

const ids = (issue, now = NOW) => detectSignals(issue, { now }).map((s) => s.id);

test('a healthy issue produces no signals', () => {
  assert.deepEqual(ids(normalizeIssue(goodIssue())), []);
});

test('the pathological issue trips every major detector', () => {
  const got = ids(normalizeIssue(badIssue()));
  for (const expected of [
    'missing-assignee',
    'vague-summary',
    'missing-description',
    'blocked-by-open-issue',
    'stale',
    'no-estimate',
    'no-components-or-labels',
    'no-discussion',
  ]) {
    assert.ok(got.includes(expected), `expected ${expected}, got ${got.join(', ')}`);
  }
});

test('signals are ordered blocker -> risk -> hint', () => {
  const signals = detectSignals(normalizeIssue(badIssue()), { now: NOW });
  const rank = { blocker: 0, risk: 1, hint: 2 };
  const ranks = signals.map((s) => rank[s.severity]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
});

test('every signal carries quotable evidence and a question', () => {
  const signals = detectSignals(normalizeIssue(badIssue()), { now: NOW });
  assert.ok(signals.length > 0);
  for (const s of signals) {
    assert.ok(s.evidence && s.evidence.trim().length > 0, `${s.id} needs evidence`);
    assert.ok(s.question && s.question.trim().length > 0, `${s.id} needs a question`);
    assert.ok(s.field, `${s.id} needs a field`);
    assert.ok(SEVERITY_WEIGHT[s.severity] > 0, `${s.id} has unknown severity ${s.severity}`);
  }
});

test('a resolved blocker is not reported', () => {
  const issue = normalizeIssue(
    jiraIssue({
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by' },
          inwardIssue: {
            key: 'PROJ-88',
            fields: {
              summary: 'Done thing',
              status: { name: 'Done', statusCategory: { key: 'done' } },
            },
          },
        },
      ],
    }),
  );
  assert.equal(ids(issue).includes('blocked-by-open-issue'), false);
});

test('thin descriptions are flagged', () => {
  const thin = normalizeIssue(jiraIssue({ description: adf('it is broken') }));
  assert.ok(ids(thin).includes('thin-description'));
});

test('a long description with a checklist is not thin', () => {
  const long = normalizeIssue(
    jiraIssue({
      description: adf(
        'Because enterprise carts fail at the payment step, we must fix this so that customers can complete checkout.\n\n- [ ] guard the handler',
      ),
    }),
  );
  assert.equal(ids(long).includes('thin-description'), false);
});

test('stale detection respects the done category', () => {
  const open = normalizeIssue(jiraIssue({ updated: '2026-10-01T00:00:00.000+0000' }));
  assert.ok(ids(open).includes('stale'));

  const done = normalizeIssue(
    jiraIssue({
      updated: '2026-10-01T00:00:00.000+0000',
      status: { name: 'Done', statusCategory: { key: 'done' } },
    }),
  );
  assert.equal(ids(done).includes('stale'), false);
});

test('detection is deterministic for the same input and clock', () => {
  const issue = normalizeIssue(badIssue());
  assert.deepEqual(detectSignals(issue, { now: NOW }), detectSignals(issue, { now: NOW }));
});

// ------------------------------------------------------------------ scoring

test('readiness is 100 for a healthy issue and strictly lower for a broken one', () => {
  const good = normalizeIssue(goodIssue());
  const bad = normalizeIssue(badIssue());
  const goodScore = scoreReadiness(detectSignals(good, { now: NOW }), good);
  const badScore = scoreReadiness(detectSignals(bad, { now: NOW }), bad);
  assert.equal(goodScore.score, 100);
  assert.equal(goodScore.band, 'ready');
  assert.ok(badScore.score < goodScore.score);
  assert.equal(badScore.band, 'not-ready');
});

test('readiness stays inside 0..100 even with absurd input', () => {
  const signals = Array.from({ length: 40 }, (_, i) => ({
    id: `s${i}`,
    severity: 'blocker',
    field: 'F',
    title: 'T',
    detail: 'D',
    evidence: 'E',
    question: 'Q',
  }));
  const { score } = scoreReadiness(signals, { statusCategory: 'new' });
  assert.equal(score, 0);
});

test('completed issues drop ownership and staleness penalties', () => {
  const signals = [
    { id: 'missing-assignee', severity: 'blocker' },
    { id: 'stale', severity: 'risk' },
  ];
  const openScore = scoreReadiness(signals, { statusCategory: 'indeterminate' });
  const doneScore = scoreReadiness(signals, { statusCategory: 'done' });
  assert.ok(doneScore.score > openScore.score);
  assert.equal(doneScore.score, 100);
});

test('bands map onto the documented thresholds', () => {
  assert.equal(scoreReadiness([], {}).band, 'ready');
  const sixHints = Array.from({ length: 6 }, (_, i) => ({ id: `h${i}`, severity: 'hint' }));
  assert.equal(scoreReadiness(sixHints, {}).band, 'needs-work');
  const threeRisks = Array.from({ length: 3 }, (_, i) => ({ id: `r${i}`, severity: 'risk' }));
  assert.equal(scoreReadiness(threeRisks, {}).band, 'needs-work');
});

// --------------------------------------------------------------- follow-ups

test('follow-ups are blockers first and respect the limit', () => {
  const signals = detectSignals(normalizeIssue(badIssue()), { now: NOW });
  const all = buildFollowUps(signals, 8);
  const three = buildFollowUps(signals, 3);
  assert.equal(three.length, 3);
  assert.deepEqual(
    three.map((q) => q.question),
    all.slice(0, 3).map((q) => q.question),
  );
  assert.equal(all[0].severity, 'blocker');
});

test('duplicate questions are collapsed', () => {
  const signals = [
    { field: 'Description', title: 'a', severity: 'risk', question: 'What changed?' },
    { field: 'Description', title: 'b', severity: 'risk', question: 'what changed' },
  ];
  assert.equal(buildFollowUps(signals, 5).length, 1);
});

test('follow-up limit is clamped to 1..8', () => {
  const signals = detectSignals(normalizeIssue(badIssue()), { now: NOW });
  assert.ok(buildFollowUps(signals, 0).length >= 1);
  assert.ok(buildFollowUps(signals, 999).length <= 8);
});

// --------------------------------------------------------------------- card

test('buildCard produces a renderable card with stats and text', () => {
  const card = buildCard(normalizeIssue(badIssue()), { now: NOW });
  assert.match(card.title, /^PROJ-101 · /);
  assert.ok(card.readiness.score >= 0 && card.readiness.score <= 100);
  const types = card.blocks.map((b) => b.type);
  assert.equal(types[0], 'stats');
  assert.equal(types[1], 'text');
  assert.ok(types.includes('list'));
  assert.ok(card.blocks.length <= 4, 'card stays within the VIVIC 4-block budget');
});

test('a clean card says so instead of showing an empty list', () => {
  const card = buildCard(normalizeIssue(goodIssue()), { now: NOW });
  assert.equal(card.signals.length, 0);
  assert.equal(card.readiness.score, 100);
  assert.match(card.verdict, /is ready to pick up/);
  assert.ok(card.blocks.some((b) => b.type === 'sentence'));
});

test('verdict wording tracks the band', () => {
  const good = normalizeIssue(goodIssue());
  const bad = normalizeIssue(badIssue());
  assert.match(verdictLine(good, scoreReadiness([], good)), /ready to pick up/);
  assert.match(
    verdictLine(bad, scoreReadiness(detectSignals(bad, { now: NOW }), bad)),
    /not ready/,
  );
});

test('an issue that blocks an open issue is not reported as blocked', () => {
  const linkType = { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' };

  const upstream = normalizeIssue(
    jiraIssue({
      issuelinks: [
        {
          type: linkType,
          outwardIssue: {
            key: 'PROJ-9',
            fields: { summary: 'downstream', status: { name: 'To Do', statusCategory: { key: 'new' } } },
          },
        },
      ],
    }),
  );
  assert.equal(upstream.links[0].direction, 'outward');
  assert.equal(ids(upstream).includes('blocked-by-open-issue'), false, 'upstream issue must not be "blocked"');

  const downstream = normalizeIssue(
    jiraIssue({
      issuelinks: [
        {
          type: linkType,
          inwardIssue: {
            key: 'PROJ-9',
            fields: {
              summary: 'upstream',
              status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
            },
          },
        },
      ],
    }),
  );
  assert.equal(downstream.links[0].direction, 'inward');
  assert.equal(ids(downstream).includes('blocked-by-open-issue'), true);
});

test('the not-ready verdict never claims blockers that do not exist', () => {
  // Five risks (55 points deducted) lands in not-ready with zero blockers.
  const risksOnly = Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, severity: 'risk' }));
  const readiness = scoreReadiness(risksOnly, { statusCategory: 'new' });
  assert.equal(readiness.band, 'not-ready');
  assert.equal(readiness.blockers, 0);

  const sentence = verdictLine({ key: 'PROJ-1' }, readiness);
  assert.equal(/0 blocking/.test(sentence), false, `verdict lied: "${sentence}"`);
  assert.match(sentence, /material gap/);
});

test('the needs-work verdict never says "0 risks" when the weight sits elsewhere', () => {
  // Regression: the needs-work branch used to name only risks, so an issue carrying one
  // blocker and zero risks (the demo's PROJ-200) printed "unless 0 risks are closed".
  const oneBlocker = [{ id: 'no-acceptance-criteria', severity: 'blocker' }];
  const readiness = scoreReadiness(oneBlocker, { statusCategory: 'new' });
  assert.equal(readiness.band, 'needs-work');
  assert.equal(readiness.blockers, 1);
  assert.equal(readiness.risks, 0);

  const sentence = verdictLine({ key: 'PROJ-200' }, readiness);
  assert.equal(/0 risk/.test(sentence), false, `verdict lied: "${sentence}"`);
  assert.match(sentence, /1 blocking gap/);
});

test('the needs-work verdict never cites a severity that is empty', () => {
  // One blocker plus two hints (22 + 8 = 30 deducted) lands in needs-work at 70 with zero
  // risks open. The sentence must name the blocker rather than print "unless 0 risks".
  const signals = [
    { id: 'a', severity: 'blocker' },
    { id: 'b', severity: 'hint' },
    { id: 'c', severity: 'hint' },
  ];
  const readiness = scoreReadiness(signals, { statusCategory: 'new' });
  assert.equal(readiness.score, 70);
  assert.equal(readiness.band, 'needs-work');
  assert.equal(readiness.risks, 0);

  const sentence = verdictLine({ key: 'PROJ-9' }, readiness);
  assert.equal(/0 risk/.test(sentence), false, `verdict lied: "${sentence}"`);
  assert.match(sentence, /1 blocking gap/);
});

test('hints alone cannot reach needs-work, so no hint wording is needed', () => {
  // Three hints deduct only 12 points, leaving 88 — still ready. A hint-only needs-work
  // sentence would therefore be unreachable, which is why verdictLine has no such branch.
  const hints = Array.from({ length: 3 }, (_, i) => ({ id: `h${i}`, severity: 'hint' }));
  const readiness = scoreReadiness(hints, { statusCategory: 'new' });
  assert.equal(readiness.band, 'ready');

  // Even every hint the engine can emit at once cannot cross into needs-work.
  const everyHint = Array.from({ length: 5 }, (_, i) => ({ id: `h${i}`, severity: 'hint' }));
  assert.equal(scoreReadiness(everyHint, { statusCategory: 'new' }).band, 'ready');
});

test('staleness detection does not silently switch off without an explicit clock', () => {
  // Regression: `Date.parse('') ?? Date.now()` yields NaN, so an omitted `now` used to
  // disable staleness instead of falling back to the wall clock.
  const stale = normalizeIssue(jiraIssue({ updated: '2020-01-01T00:00:00.000+0000' }));
  const withoutClock = detectSignals(stale);
  assert.equal(
    withoutClock.some((s) => s.id === 'stale'),
    true,
    'a six-year-old open issue must be flagged as stale even with no explicit now',
  );
});

test('cardToText is complete enough to answer in chat', () => {
  const card = buildCard(normalizeIssue(badIssue()), { now: NOW });
  const text = cardToText(card);
  assert.match(text, /Readiness \d+\/100/);
  assert.match(text, /Ask before starting:/);
  assert.match(text, /\[blocker\]/);
});

test('the same issue yields identical cards twice', () => {
  const issue = normalizeIssue(jiraIssue());
  assert.deepEqual(buildCard(issue, { now: NOW }), buildCard(issue, { now: NOW }));
});

// ------------------------------------------------- score and gap list must agree

test('a Done issue never shows a score that contradicts its own gap list', () => {
  // Regression: scoreReadiness filtered the signals for a Done issue, but buildCard,
  // gapsToText and cardToAdf all used the unfiltered list. A finished issue rendered as
  // "100/100 ready to pick up" directly above six gaps, two of them blockers.
  const done = normalizeIssue(
    jiraIssue({
      status: { name: 'Done', statusCategory: { key: 'done' } },
      assignee: null,
      priority: { name: 'Highest' },
      description: adf('Given a cart When pay Then confirm. Cause: the SDK upgrade drops the handler.'),
      issuelinks: [
        {
          type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
          direction: 'inward',
          inwardIssue: {
            key: 'PROJ-9',
            fields: { summary: 'Upgrade payment SDK', status: { name: 'Open', statusCategory: { key: 'new' } } },
          },
        },
      ],
    }),
  );

  const card = buildCard(done, { now: NOW });

  const blockersListed = card.signals.filter((s) => s.severity === 'blocker').length;
  assert.equal(blockersListed, card.readiness.blockers, 'the stats block must match the gaps underneath it');
  assert.equal(
    card.signals.length,
    card.readiness.blockers + card.readiness.risks + card.readiness.hints,
    'every gap must be counted exactly once',
  );

  // And the Rovo text must not list gaps the score does not count.
  const text = cardToText(card);
  const listedInText = (text.match(/^- \[(\w+)\]/gm) ?? []).length;
  assert.equal(
    listedInText,
    card.signals.length,
    `cardToText lists ${listedInText} gaps for a card that has ${card.signals.length}:\n${text}`,
  );
  if (card.readiness.blockers === 0) {
    assert.equal(
      /\[blocker\]/.test(text),
      false,
      `the score counts 0 blockers but the text lists one:\n${text}`,
    );
  }
});

test('a Done issue is scored on the same signals it displays', () => {
  const done = normalizeIssue(
    jiraIssue({ status: { name: 'Done', statusCategory: { key: 'done' } }, assignee: null }),
  );
  const signals = detectSignals(done, { now: NOW });
  const card = buildCard(done, { now: NOW });

  assert.deepEqual(
    card.signals.map((s) => s.id),
    applicableSignals(signals, done).map((s) => s.id),
    'buildCard must present exactly the signals scoreReadiness counted',
  );
});

// ------------------------------------------------------- evidence must be truthful

test('an image-only description is not reported as an empty field', () => {
  // Regression: adfToText renders a screenshot as "", so the gap's evidence claimed
  // "Description: (empty)" for a field that actually held an attachment. The gap itself
  // is legitimate — an image is not a statement of the problem — but the evidence lied.
  const imageOnly = normalizeIssue(
    jiraIssue({
      description: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'mediaSingle',
            attrs: { layout: 'center' },
            content: [{ type: 'media', attrs: { id: 'm', type: 'file', collection: 'c', alt: 'stack trace' } }],
          },
        ],
      },
    }),
  );

  assert.equal(imageOnly.descriptionText, '', 'a screenshot carries no text');
  assert.equal(imageOnly.descriptionMediaCount, 1);

  const gap = detectSignals(imageOnly, { now: NOW }).find((s) => s.id === 'missing-description');
  assert.ok(gap, 'the gap itself is still real');
  assert.equal(/empty/i.test(gap.evidence), false, `evidence must not claim an empty field: "${gap.evidence}"`);
  assert.match(gap.evidence, /attachment/i);
});

test('a genuinely empty description still reports (empty)', () => {
  const empty = normalizeIssue(jiraIssue({ description: null }));
  const gap = detectSignals(empty, { now: NOW }).find((s) => s.id === 'missing-description');
  assert.equal(gap?.evidence, 'Description: (empty)', 'the truthful answer for an empty field is still (empty)');
});

test('countMediaNodes counts images and inline media only', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'see below' }] },
      { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'a' } }] },
      { type: 'mediaGroup', content: [{ type: 'media', attrs: { id: 'b' } }, { type: 'mediaInline', attrs: { id: 'c' } }] },
    ],
  };
  assert.equal(countMediaNodes(doc), 3);
  assert.equal(countMediaNodes(null), 0);
  assert.equal(countMediaNodes(adf('plain text')), 0);
});
