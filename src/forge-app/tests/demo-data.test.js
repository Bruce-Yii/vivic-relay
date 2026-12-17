/**
 * The three demo issues, built from tests/demo-data.json.
 *
 * Why a JSON file plus a generator: DEMO-DATA.md is what a human reads while building the
 * Jira site, and this test is what proves the scores. When the markdown held its own copy
 * of the field values, nothing stopped the two from diverging — the first version of this
 * test asserted numbers from its own fixture while the markdown beside it was never read,
 * so the doc could claim "every score below is asserted" and still drift.
 *
 * Now there is one source: tests/demo-data.json. The markdown is generated from it, and
 * these tests read the same file. Edit the JSON, run `npm run sync-docs`, run `npm run verify`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { adf } from './fixtures.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = JSON.parse(readFileSync(join(ROOT, 'tests', 'demo-data.json'), 'utf8'));
const NOW = Date.parse(DATA.now);

/** Build a Jira REST payload from the JSON entry, applying the shared defaults. */
function toPayload(entry) {
  const { descriptionText, ...rest } = entry.fields;
  return {
    id: String(10000 + entry.key.length),
    key: entry.key,
    fields: {
      ...DATA.defaults,
      ...rest,
      // The JSON stores description as plain text; Jira stores ADF.
      description: descriptionText === undefined ? (rest.description ?? null) : adf(descriptionText),
    },
  };
}

const byKey = Object.fromEntries(DATA.issues.map((e) => [e.key, toPayload(e)]));
const cardFor = (key, now = NOW) => buildCard(normalizeIssue(byKey[key]), { now });

test('the demo data file declares the three issues the video uses', () => {
  assert.deepEqual(DATA.issues.map((e) => e.key), ['PROJ-142', 'PROJ-101', 'PROJ-200']);
});

test('every issue scores what the JSON declares and DEMO-DATA.md prints', () => {
  for (const entry of DATA.issues) {
    const card = cardFor(entry.key);
    if (entry.expect.score !== undefined) {
      assert.equal(
        card.readiness.score,
        entry.expect.score,
        `${entry.key} should score ${entry.expect.score}, got ${card.readiness.score}`,
      );
    }
    assert.equal(
      card.readiness.band,
      entry.expect.band,
      `${entry.key} should be ${entry.expect.band}, got ${card.readiness.band} (${card.readiness.score})`,
    );
  }
});

test('PROJ-142 reads 0/100 with the gaps the video narrates', () => {
  const c = cardFor('PROJ-142');
  const titles = c.signals.map((s) => s.title);
  for (const expected of [
    'No owner',
    'No description',
    'Blocked by 1 unfinished issue',
    'Summary does not name the work',
  ]) {
    assert.ok(titles.includes(expected), `missing "${expected}" — got: ${titles.join(' | ')}`);
  }
});

test('PROJ-101 reads 100/100 with no gaps invented', () => {
  const c = cardFor('PROJ-101');
  assert.deepEqual(c.signals, [], 'a clean issue must produce no gaps');
});

test('PROJ-200 lands in needs-work so the "expect rework" line is true', () => {
  const c = cardFor('PROJ-200');
  assert.ok(
    c.readiness.score >= 50 && c.readiness.score <= 79,
    `needs-work is 50–79, got ${c.readiness.score}`,
  );
  assert.match(c.verdict, /can start, but expects rework/);
  assert.equal(
    /0 risk|0 blocking/.test(c.verdict),
    false,
    `the verdict must not cite an empty severity: "${c.verdict}"`,
  );
});

test('PROJ-200 reports the gaps the script attributes to it', () => {
  const ids = cardFor('PROJ-200').signals.map((s) => s.id);
  for (const expected of ['no-acceptance-criteria', 'no-estimate', 'no-motivation']) {
    assert.ok(ids.includes(expected), `missing "${expected}" — got: ${ids.join(', ')}`);
  }
});

test('the three demo issues cover three different bands', () => {
  const bands = DATA.issues.map((e) => cardFor(e.key).readiness.band);
  assert.deepEqual(bands, ['not-ready', 'ready', 'needs-work']);
});

test('PROJ-142 stays 0/100 but loses one risk when built fresh on recording day', () => {
  // The staleness gap needs a 14-day-old `updated`. An issue created the same day scores
  // the same 0 but reads 3/2/3 instead of 3/3/3, so the voice-over must not quote exact
  // counts as if they were fixed. VIDEO-SCRIPT.md carries a recording note for this.
  const recordingDay = Date.parse('2026-12-17T12:00:00.000Z');
  const fresh = { ...byKey['PROJ-142'], fields: { ...byKey['PROJ-142'].fields, updated: '2026-12-17T09:00:00.000+0000' } };
  const stale = cardFor('PROJ-142');
  const sameDay = buildCard(normalizeIssue(fresh), { now: recordingDay });

  assert.equal(sameDay.readiness.score, 0, 'the score must not depend on staleness');
  assert.equal(sameDay.readiness.risks, stale.readiness.risks - 1);
  assert.equal(
    sameDay.signals.some((s) => s.id === 'stale'),
    false,
    'a fresh issue must not report staleness',
  );
});

test('DEMO-DATA.md is in sync with the JSON', () => {
  // The markdown is generated, so a hand edit must fail here.
  //
  // An earlier version only asserted that `0/100` appeared *somewhere* in the file. That
  // passed even after the score was changed by hand, because the string also appears in the
  // caveats section. A drift guard that cannot fail is worse than none: it reads as proof.
  // Regenerating and comparing the bytes is the only check that is actually load-bearing.
  //
  // Both sides are LF-normalised. The generator writes LF; a CRLF checkout would
  // otherwise read back a file that differs from what the generator just produced, and this
  // test failed on a clean Windows clone for exactly that reason.
  const readLf = () => readFileSync(join(ROOT, 'DEMO-DATA.md'), 'utf8').replace(/\r\n/g, '\n');
  const md = readLf();

  execFileSync(process.execPath, [join(ROOT, 'scripts', 'sync-demo-data.mjs')], {
    cwd: ROOT,
    stdio: 'pipe',
  });
  const regenerated = readLf();

  assert.equal(
    md,
    regenerated,
    'DEMO-DATA.md does not match what the generator produces. It is a generated file — ' +
      'edit tests/demo-data.json and run `npm run sync-docs` instead of editing the markdown.',
  );
});

test('the agent prompt quotes no score that the engine would not produce', () => {
  // The prompt's examples are the agent's only model of what an answer looks like, and an
  // invented number there leaks into real answers. Every score it quotes must be one the
  // engine actually returns for the demo data.
  const prompt = readFileSync(join(ROOT, 'resources/agent/prompts/agent-prompt.md'), 'utf8');
  const real = new Set(DATA.issues.map((e) => cardFor(e.key).readiness.score));

  for (const match of prompt.matchAll(/(\d+)\/100/g)) {
    const quoted = Number(match[1]);
    assert.ok(
      real.has(quoted),
      `agent-prompt.md quotes ${quoted}/100, which no demo issue produces ` +
        `(${[...real].join(', ')}). Read the number off a tool result instead.`,
    );
  }
});
