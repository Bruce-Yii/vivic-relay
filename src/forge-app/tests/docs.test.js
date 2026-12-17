/**
 * Documentation honesty tests.
 *
 * The install guide and the video script tell a judge and an editor what they will see.
 * If the engine changes and those numbers drift, the demo records the wrong thing and
 * the judge's checklist no longer matches reality. These tests bind the documents to the
 * engine's actual output for the shared fixtures.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { NOW, badIssue, goodIssue } from './fixtures.js';
import { countRegisteredTests } from './support/test-count.mjs';
import { parseSpelled, spelledTestsRegex } from '../scripts/spelled-number.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// LF-normalised: these assertions match on `\n` and `\n\n`, which a CRLF checkout breaks.
const read = (name) => readFileSync(join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');

const badCard = buildCard(normalizeIssue(badIssue()), { now: NOW });
const goodCard = buildCard(normalizeIssue(goodIssue()), { now: NOW });

test('the demo fixtures produce the contrast the docs promise', () => {
  assert.equal(badCard.readiness.score, 0, 'the hero issue must read 0/100');
  assert.equal(badCard.readiness.band, 'not-ready');
  assert.equal(goodCard.readiness.score, 100, 'the clean issue must read 100/100');
  assert.equal(goodCard.readiness.band, 'ready');
  assert.equal(goodCard.signals.length, 0, 'the clean issue must have no gaps');
});

test('the hero issue really does show the four headline gaps', () => {
  const titles = badCard.signals.map((s) => s.title);
  for (const expected of [
    'No owner',
    'No description',
    'Blocked by 1 unfinished issue',
    'Summary does not name the work',
  ]) {
    assert.ok(titles.includes(expected), `expected gap "${expected}", got: ${titles.join(' | ')}`);
  }
});

test('the video script quotes the real score and the real gap titles', () => {
  const script = read('VIDEO-SCRIPT.md');
  assert.match(script, /0\/100/, 'the script must quote 0/100');
  assert.equal(/23\/100/.test(script), false, 'the script still quotes a stale score');
  assert.match(script, /No owner/);
  assert.match(script, /No description/);
  // The live demo issue is blocked by MOBL-66, not the PROJ-88 fixture. The exact key is
  // asserted against the seed payload in video-assets.test.js; here we only require that
  // the script names some real blocker rather than a stale one.
  assert.match(script, /Blocked by (MOBL|PROJ)-\d+/, 'the script must name the blocking issue');
});

test('the install guide quotes the real score and band thresholds', () => {
  const guide = read('INSTALL.md');
  assert.match(guide, /0\/100/, 'the guide must quote 0/100 for the bad issue');
  assert.match(guide, /100\/100/, 'the guide must quote 100/100 for the clean issue');
  assert.equal(/below 30\/100/.test(guide), false, 'the guide still quotes a stale threshold');
});

test('the documented severity weights match the engine', async () => {
  const { SEVERITY_WEIGHT } = await import('../src/core/engine.js');
  const guide = read('INSTALL.md');
  const sub = read('SUBMISSION.md');
  for (const [severity, weight] of Object.entries(SEVERITY_WEIGHT)) {
    const re = new RegExp(`${severity}\\s*(?:\\|\\s*)?${weight}`, 'i');
    assert.ok(re.test(guide) || re.test(sub), `weight ${weight} for ${severity} is not documented`);
  }
});

test('the band thresholds in the docs match the engine', () => {
  // engine: >=80 ready, >=50 needs-work, else not-ready
  const guide = read('INSTALL.md');
  assert.match(guide, /80–100|80-100/);
  assert.match(guide, /50–79|50-79/);
  assert.match(guide, /0–49|0-49/);
});

test('every document referenced from the README exists', () => {
  const readme = read('README.md');
  for (const doc of ['INSTALL.md', 'SUBMISSION.md', 'VIDEO-SCRIPT.md', 'HANDOFF.md']) {
    assert.ok(readme.includes(doc), `README does not mention ${doc}`);
    assert.ok(existsSync(join(ROOT, doc)), `${doc} is referenced but missing`);
  }
});

test('the test count quoted in the docs matches the number of tests defined', () => {
  // Count registrations, not `^test(` lines. A test declared inside a `for` loop registers
  // once per iteration, and the regex saw it once: `issue-shapes.test.js` declares 3 at
 // column 0 and registers 41, so the docs quoted 198 while `npm test` reported 248. A
  // judge comparing the two numbers sees a false claim. `countRegisteredTests()` imports
  // every module with `node:test` stubbed, so it is exactly what the runner counts.
  const defined = countRegisteredTests();
  assert.ok(defined > 0, 'could not count any tests');

  // Every `<number> tests` claim in every document, not just the first one. The original
  // version read only the first match per file, so README could say "113 tests" in its
  // status table and "98 tests" in its directory tree and pass.
  //
  // The optional `offline`/`unit` qualifier matters: SUBMISSION.md said "145 offline tests"
  // next to two correct "148 tests" lines, and the plain `\d+ tests` regex skipped it, so
  // neither this test nor the sync script ever saw the stale number.
  for (const doc of ['README.md', 'SUBMISSION.md', 'HANDOFF.md']) {
    const text = read(doc);
    const claims = [...text.matchAll(/\b(\d+)\s+(?:(?:offline|unit|automated)\s+)?tests\b/g)].map((m) => Number(m[1]));
    assert.ok(claims.length > 0, `${doc} should quote the test count somewhere`);
    for (const quoted of claims) {
      assert.equal(
        quoted,
        defined,
        `${doc} claims ${quoted} tests but ${defined} are defined. ` +
          `Update the copy, or run: node scripts/sync-test-count.mjs`,
      );
    }
  }
});

test('no document contains the word "undefined"', () => {
  // scripts/sync-test-count.mjs used to index a 10-element array with 11 and wrote the
  // literal string "undefined-three tests" into VIDEO-SCRIPT.md — text that would have
  // been read aloud in the demo video. A generated artifact must never ship that token.
  for (const doc of ['README.md', 'SUBMISSION.md', 'VIDEO-SCRIPT.md', 'HANDOFF.md', 'INSTALL.md']) {
    const text = read(doc);
    assert.equal(
      /undefined/.test(text),
      false,
      `${doc} contains the literal "undefined" — a generator wrote a broken value into prose`,
    );
  }
});

test('the voice-over never repeats a spelled-out number', () => {
  // Regression: the spelled-number regex matched the hyphenated tail of a phrase it had
  // already expanded, so the script read "one hundred one hundred ... twenty-eight tests".
  // That sentence is read aloud in the video, so the damage is immediate.
  const script = read('VIDEO-SCRIPT.md');
  assert.equal(
    /(?:one hundred\s+){2,}/i.test(script),
    false,
    'the script stacks "one hundred" — the sync script re-expanded an already-expanded phrase',
  );
  assert.equal(
    /hundred (?:one hundred|hundred)/i.test(script),
    false,
    'the script contains a malformed spelled-out number',
  );
});

test('the spelled-out test count in the voice-over matches the real number', () => {
  // `sync-test-count.mjs` rewrites the spoken number in VIDEO-SCRIPT.md, so this asserts
  // the number a viewer hears equals the number the runner reports.
  //
  // It found a real hole: the script's pattern used to be `words.slice(11)` —
  // `twelve`..`twenty` — so a bare tens word like `ninety` never matched and
  // "one hundred ninety tests" sat in the voice-over unsynced while every other document
  // said 248. The pattern is now shared with the sync script, so the two cannot disagree.
  //
  // Matching with the shared pattern also matters for correctness of this test itself: the
  // first version captured `([a-z][a-z -]*?) tests`, which swallows the whole clause
  // ("pure functions with one hundred ninety") and only produced the right answer because
  // the reducer skipped unknown words. One stray "one" earlier in the sentence would have
  // made it assert a number nobody wrote.
  const script = read('VIDEO-SCRIPT.md');
  const defined = countRegisteredTests();
  const match = spelledTestsRegex().exec(script);
  const spoken = match?.[0].replace(/\s+tests$/i, '').trim();

  assert.ok(spoken, 'VIDEO-SCRIPT.md should state the test count in words for the voice-over');
  const value = parseSpelled(spoken);

  assert.equal(
    value,
    defined,
    `the voice-over says "${spoken} tests" (${value}) but ${defined} are defined. ` +
      'Run: node scripts/sync-test-count.mjs',
  );
});

test('VIDEO-KIT.md quotes the same scores as the engine', async () => {
  // The kit is the hand-off document for the video editor. If it quotes a score the engine
  // no longer produces, the editor cuts a video around a number that never appears on screen.
  const kitPath = join(ROOT, 'VIDEO-KIT.md');
  if (!existsSync(kitPath)) return;

  const kit = readFileSync(kitPath, 'utf8').replace(/\r\n/g, '\n');
  const { buildCard } = await import('../src/core/engine.js');
  const { normalizeIssue } = await import('../src/core/issue.js');
  const { adf } = await import('./fixtures.js');
  const data = JSON.parse(readFileSync(join(ROOT, 'tests', 'demo-data.json'), 'utf8'));
  const now = Date.parse(data.now);

  for (const entry of data.issues) {
    const { descriptionText, ...rest } = entry.fields;
    const payload = {
      id: '1',
      key: entry.key,
      fields: {
        ...data.defaults,
        ...rest,
        description: descriptionText === undefined ? (rest.description ?? null) : adf(descriptionText),
      },
    };
    const card = buildCard(normalizeIssue(payload), { now });
    const claimed = `${entry.key}\` | **${card.readiness.score}/100**`;

    assert.ok(
      kit.includes(claimed),
      `VIDEO-KIT.md should show ${entry.key} as ${card.readiness.score}/100 — expected the ` +
        `exact row "${claimed}" so a stale score fails here instead of reaching the video`,
    );
  }
});

test('no document quotes a test count that is not the real one', () => {
  // `docs.test.js` already checks README, SUBMISSION and HANDOFF. VIDEO-KIT.md was not in
  // that list and carried `130` while the suite ran 248 — a number no test bound, so it
  // drifted silently until a human read the file. Every document that names a count is
  // checked here, and the list is derived from the directory rather than hardcoded, so a
  // new document cannot slip past by not being enumerated.
  const defined = countRegisteredTests();
  const dir = join(ROOT);

  for (const name of readdirSync(dir).filter((n) => n.endsWith('.md'))) {
    const text = read(name);
    const claims = [...text.matchAll(/\b(\d+)\s+(?:(?:offline|unit|automated)\s+)?tests\b/g)].map((m) => Number(m[1]));
    for (const quoted of claims) {
      assert.equal(
        quoted,
        defined,
        `${name} claims ${quoted} tests but ${defined} are defined. ` +
          'Either quote the real number, or stop quoting a count that no test binds.',
      );
    }
  }
});

test('sync-test-count is idempotent', () => {
  // The first broken version was not: running it twice corrupted the copy further. A sync
  // script that cannot be re-run safely will eventually be run twice.
  const before = read('VIDEO-SCRIPT.md');

  execFileSync(process.execPath, [join(ROOT, 'scripts', 'sync-test-count.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const afterFirst = read('VIDEO-SCRIPT.md');

  const second = execFileSync(process.execPath, [join(ROOT, 'scripts', 'sync-test-count.mjs')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const afterSecond = read('VIDEO-SCRIPT.md');

  assert.equal(
    afterFirst,
    before,
    'the first run changed VIDEO-SCRIPT.md — the committed copy is stale. Run `npm run sync-docs`.',
  );
  assert.equal(afterSecond, afterFirst, 'running sync twice changed the output again');
  assert.match(second, /unchanged\s+VIDEO-SCRIPT\.md/, 'the second run should report no change');
});
