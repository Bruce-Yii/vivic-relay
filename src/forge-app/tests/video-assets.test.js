/**
 * The video assets must match what the engine actually produces.
 *
 * `video-assets/` is what the video editor cuts the video against. If a score, a gap count or an issue
 * key in those files drifts from the engine, the voice-over describes something that is not
 * on screen. These tests read the generated assets and the same seed payload they were
 * generated from, so a stale asset fails here instead of in the finished video.
 *
 * Regenerate with: node scripts/make-video-assets.mjs <seed-result.json>
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(ROOT, 'video-assets');

// LF-normalised. captions.srt is split on `\n\n`, which on a CRLF checkout finds one cue
// instead of 21 — that made this file fail on a clean Windows clone.
const read = (name) => readFileSync(join(ASSETS, name), 'utf8').replace(/\r\n/g, '\n');
const haveAssets = existsSync(join(ASSETS, 'demo-cards.json'));

// The seed payload used to live only in TEMP, so on a clean clone every drift guard below
// skipped and one crashed on `cards[undefined]`. `tests/seed-readback.json` is the same
// read-back, redacted of the site/cloud identifiers and committed, so these tests actually
// run for a judge. SEED_RESULT still overrides it when re-recording against a fresh seed.
const committedSeed = join(ROOT, 'tests', 'seed-readback.json');
const seedPath = process.env.SEED_RESULT ?? (existsSync(committedSeed) ? committedSeed : null);
const seed = seedPath && existsSync(seedPath) ? JSON.parse(readFileSync(seedPath, 'utf8')) : null;

// Keys are discovered by summary, because Jira never reuses a key: every reseed produces a
// new set (MOBL-66…, then MOBL-70…). A hardcoded list would go stale on the first rerun.
const bySummary = (fragment) =>
  Object.entries(seed?.readback ?? {}).find(([, rb]) =>
    String(rb?.raw?.fields?.summary ?? '').includes(fragment),
  )?.[0];

const ROLES = [
  { key: bySummary('Fix bug'), role: 'hero' },
  { key: bySummary('Restore Safari 17'), role: 'contrast' },
  { key: bySummary('Add retry to the webhook'), role: 'halfway' },
];

/**
 * The clock the assets were generated with.
 *
 * These drift guards used to score the seed with `Date.now()`, which makes them a time
 * bomb: the committed read-back is dated 2026-12-16, the engine reports `stale` 14 days
 * later, and from 2026-12-30 the contrast issue would score 89 instead of 100 and the hero
 * would read 3/3/3 instead of 3/2/3 — so every assertion below would fail with no code
 * change. Winners are announced 2027-02-15, long after that.
 *
 * The generator now writes the instant it used into `on-screen-text.json`, so the guard
 * checks "the assets equal the engine's output for the seed, at generation time" instead of
 * "at whatever time you happen to run the tests".
 */
const generatedAt = haveAssets ? Date.parse(JSON.parse(read('on-screen-text.json')).generatedAt) : NaN;
const GENERATED_NOW = Number.isFinite(generatedAt) ? generatedAt : null;

test('the assets record the clock they were generated with', { skip: !haveAssets && 'video-assets/ not generated' }, () => {
  assert.ok(
    GENERATED_NOW !== null,
    'on-screen-text.json must carry a valid ISO `generatedAt`. Without it the drift guards ' +
      'fall back to the wall clock and start failing 14 days after the seed was captured.',
  );
});

test('video-assets exist and are non-empty', { skip: !haveAssets && 'video-assets/ not generated' }, () => {
  for (const file of [
    'demo-cards.json',
    'hero-card.txt',
    'contrast-card.txt',
    'halfway-card.txt',
    'captions.srt',
    'on-screen-text.json',
  ]) {
    const path = join(ASSETS, file);
    assert.ok(existsSync(path), `${file} is missing`);
    assert.ok(readFileSync(path, 'utf8').trim().length > 0, `${file} is empty`);
  }
});

// Every test below that needs the seed payload must skip when it is absent. The three-band
// check used to guard only on `!haveAssets`, so a clean clone — where the seed is not
// committed — hit `cards[undefined].readiness` and failed. That made `npm run verify`, the
// first command README tells a judge to run, exit non-zero on a fresh checkout.
const needsSeed = !haveAssets || !seed || GENERATED_NOW === null;

/** Score one seeded issue at generation time, not at wall-clock time. */
const liveCard = (key) =>
  buildCard(normalizeIssue(seed.readback[key].raw, { comments: seed.readback[key].comments }), {
    now: GENERATED_NOW,
  });

test('the three roles cover three different bands', { skip: needsSeed && 'seed payload not available' }, () => {
  const cards = JSON.parse(read('demo-cards.json'));
  const bands = ROLES.map(({ key }) => cards[key].readiness.band);
  assert.deepEqual(bands, ['not-ready', 'ready', 'needs-work']);
});

test('every asset quotes the score the engine computed', { skip: needsSeed && 'seed payload not available' }, () => {
  const cards = JSON.parse(read('demo-cards.json'));

  for (const { key, role } of ROLES) {
    const rb = seed.readback[key];
    assert.ok(rb, `seed payload has no read-back for ${key}`);

    const live = liveCard(key);
    assert.equal(
      cards[key].readiness.score,
      live.readiness.score,
      `${key} scores ${live.readiness.score} on the live data but video-assets says ` +
        `${cards[key].readiness.score}. Regenerate: node scripts/make-video-assets.mjs <seed>`,
    );

    // The read-aloud sheet is what the voice-over reads from.
    const sheet = read(`${role}-card.txt`);
    assert.match(
      sheet,
      new RegExp(`SCORE: ${live.readiness.score}/100`),
      `${role}-card.txt does not quote ${live.readiness.score}/100`,
    );
    assert.ok(sheet.includes(key), `${role}-card.txt does not name ${key}`);
  }
});

test('the hero sheet lists exactly the gaps the engine found', { skip: needsSeed && 'seed payload not available' }, () => {
  const live = liveCard(ROLES[0].key);
  const sheet = read('hero-card.txt');

  for (const signal of live.signals) {
    assert.ok(sheet.includes(signal.title), `hero-card.txt omits the gap "${signal.title}"`);
  }
  for (const signal of live.signals) {
    assert.ok(sheet.includes(signal.evidence), `hero-card.txt omits the evidence "${signal.evidence}"`);
  }
});

test('captions quote the live gap counts, not a hardcoded number', { skip: needsSeed && 'seed payload not available' }, () => {
  const live = liveCard(ROLES[0].key);
  const srt = read('captions.srt');

  const expected =
    `${live.readiness.blockers} blocker${live.readiness.blockers === 1 ? '' : 's'}, ` +
    `${live.readiness.risks} risk${live.readiness.risks === 1 ? '' : 's'}, ` +
    `and ${live.readiness.hints} hint${live.readiness.hints === 1 ? '' : 's'}`;
  assert.ok(
    srt.includes(expected),
    `captions.srt should quote "${expected}" — the live panel reads ` +
      `${live.readiness.blockers}/${live.readiness.risks}/${live.readiness.hints}`,
  );
});

test('captions name the real blocker key, not a fixture key', { skip: needsSeed && 'seed payload not available' }, () => {
  const live = liveCard(ROLES[0].key);
  const blockerSignal = live.signals.find((s) => s.id === 'blocked-by-open-issue');
  assert.ok(blockerSignal, 'the hero issue should be blocked');

  const blockerKey = blockerSignal.evidence.match(/([A-Z]+-\d+)/)?.[1];
  assert.ok(blockerKey, `could not read a key from the evidence: ${blockerSignal.evidence}`);

  const srt = read('captions.srt');
  assert.ok(srt.includes(blockerKey), `captions.srt should name ${blockerKey}`);
  assert.equal(/PROJ-\d+/.test(srt), false, 'captions.srt still names a fixture key');
});

test('captions are well-formed SRT', { skip: !haveAssets }, () => {
  const blocks = read('captions.srt').trim().split('\n\n');
  assert.ok(blocks.length >= 20, `expected at least 20 cues, found ${blocks.length}`);

  const timecode = /^\d{2}:\d{2}:\d{2},\d{3} --> \d{2}:\d{2}:\d{2},\d{3}$/;
  blocks.forEach((block, i) => {
    const lines = block.split('\n');
    assert.equal(lines[0], String(i + 1), `cue ${i + 1} is numbered wrongly`);
    assert.match(lines[1], timecode, `cue ${i + 1} has a malformed timecode: ${lines[1]}`);
    assert.ok(lines.length >= 3, `cue ${i + 1} has no text`);
    assert.ok(lines.slice(2).join(' ').trim().length > 0, `cue ${i + 1} text is empty`);
  });
});

test('captions stay inside the five-minute limit', { skip: !haveAssets }, () => {
  const blocks = read('captions.srt').trim().split('\n\n');
  const last = blocks[blocks.length - 1].split('\n')[1];
  const end = last.split(' --> ')[1];
  const [h, m, s] = end.split(':').map((v) => Number(v.replace(',', '.')));

  const seconds = h * 3600 + m * 60 + s;
  assert.ok(seconds <= 300, `the last cue ends at ${end}, past the 5:00 ceiling`);
});

test('on-screen-text lists the tool names the manifest declares', { skip: !haveAssets }, () => {
  const caps = JSON.parse(read('on-screen-text.json'));
  const manifest = readFileSync(join(ROOT, 'manifest.yml'), 'utf8').replace(/\r\n/g, '\n');
  const declared = [...manifest.matchAll(/^\s+- key: (read-context-card|list-context-gaps|generate-follow-ups|post-context-card|audit-project-readiness)$/gm)]
    .map((m) => m[1]);

  assert.ok(declared.length > 0, 'no action keys found in the manifest');
  for (const tool of caps.toolNames) {
    assert.ok(declared.includes(tool), `on-screen-text.json names ${tool}, which the manifest does not declare`);
  }
});

test('no asset still refers to the fixture project', { skip: !haveAssets }, () => {
  for (const file of ['hero-card.txt', 'contrast-card.txt', 'halfway-card.txt', 'captions.srt', 'on-screen-text.json']) {
    assert.equal(
      /PROJ-\d+/.test(read(file)),
      false,
      `${file} still names a PROJ-* fixture key; the live demo issues are MOBL-*`,
    );
  }
});
