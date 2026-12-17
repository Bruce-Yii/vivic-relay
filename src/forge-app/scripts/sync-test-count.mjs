/**
 * Rewrite the quoted test count in the docs to match the number of tests actually
 * defined. Exists because tests/docs.test.js compares the two, and updating the number
 * by hand in four files is exactly the kind of chore that gets skipped.
 *
 * Usage: node scripts/sync-test-count.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countRegisteredTests } from '../tests/support/test-count.mjs';
import { spell, spelledTestsRegex } from './spelled-number.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Count registrations, not `^test(` lines. A test declared inside a `for` loop registers
// once per iteration and the regex saw it once, so this script used to write 198 into the
// docs while `npm test` reported 248. Both this script and tests/docs.test.js now share one
// counter that imports the modules with `node:test` stubbed, so they cannot disagree.
const defined = countRegisteredTests();

/** Replace the first `<number> tests` occurrence, and the spelled-out variant. */
function rewrite(path, transforms) {
  const full = join(ROOT, path);
  // Read LF-normalised and write back with the same endings. A CRLF checkout would
  // otherwise make every regex below fail to match, and the file would be rewritten with
  // mixed endings.
  const before = readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  let after = before;
  for (const transform of transforms) after = transform(after);
  if (after === before) {
    console.log(`  unchanged ${path}`);
    return;
  }
  writeFileSync(full, after, 'utf8');
  console.log(`  updated   ${path}`);
}

console.log(`Defined tests: ${defined}`);

// Every transform below is global. A non-global regex silently rewrites only the first
// occurrence, which is how README and SUBMISSION kept a stale "98 tests" next to a correct
// "113 tests" in the same file.
// `adjective` was defined here but never passed to any rewrite() call, so "145 offline
// tests" in SUBMISSION.md was invisible to both this script and the docs test (whose regex
// requires the number to sit directly before "tests"). Every rewrite now receives it.
const numeric = (text) => text.replace(/\b\d+\s+tests\b/g, `${defined} tests`);
const adjective = (text) => text.replace(/\b\d+\s+offline tests\b/g, `${defined} offline tests`);

// The spelled-out pattern lives in `scripts/spelled-number.mjs`, shared with
// `tests/docs.test.js` so the test checks exactly what this script writes.
//
// Its predecessor was broken in two ways at once: `[a-z]+-[a-z]+` matched the hyphenated
// tail of an already-expanded phrase and stacked "one hundred" seven times in the
// voice-over; and after that was narrowed to `words.slice(11)` — `twelve`..`twenty` — a bare
// tens word like `ninety` stopped matching entirely, so `one hundred ninety tests` in
// VIDEO-SCRIPT.md was never synced again. The shared pattern enumerates every form.
const spelled = (text) =>
  text.replace(spelledTestsRegex(), `${spell(defined)} tests`);
const passLine = (text) => text.replace(/pass \d+/g, `pass ${defined}`);
const zhCount = (text) => text.replace(/(\d+)(\s*项(?:离线)?测试)/g, `${defined}$2`);

rewrite('README.md', [numeric, adjective, passLine, zhCount]);
rewrite('SUBMISSION.md', [numeric, adjective]);
rewrite('VIDEO-SCRIPT.md', [spelled, passLine]);
rewrite('HANDOFF.md', [numeric, adjective]);

// docs/BRIEF.md and docs/WORK-LEDGER.md are deliberately NOT rewritten. They record what
// was true when it was written — including historical entries like "测试数从 88 增至 98".
// A global replace silently rewrote those past entries to the current count, corrupting
// the record. They now quote the count with an explicit "（2026-12-16 核对：122）" style
// marker so a reader can tell a live number from a dated one.

console.log('Done. Run: npm run verify');
