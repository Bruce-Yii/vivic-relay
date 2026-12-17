/**
 * How many tests the suite really registers.
 *
 * Shared by `tests/docs.test.js` (which asserts the documents quote this number) and
 * `scripts/sync-test-count.mjs` (which rewrites them to it). Both used to count `^test\(`
 * with a regex, and both were wrong by 50: a test declared inside a `for` loop registers
 * once per iteration, and the regex saw it once.
 *
 * The count is taken by importing every test module with `node:test` replaced by a counting
 * stub, which is exact and cannot drift from what the runner does. It runs in a child
 * process so the real suite's module registry is untouched, and because test bodies are
 * never invoked there is no recursion even though `docs.test.js` is one of the files
 * counted.
 */

import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ENTRY = join(HERE, 'count-tests.mjs');

/** @returns {number} the number of tests `node --test` will report. */
export function countRegisteredTests() {
  const stdout = execFileSync(process.execPath, [ENTRY], {
    cwd: resolve(HERE, '..', '..'),
    encoding: 'utf8',
    timeout: 60_000,
  });
  const parsed = JSON.parse(stdout.trim().split('\n').pop());
  if (!Number.isInteger(parsed?.count) || parsed.count <= 0) {
    throw new Error(`could not count tests: ${stdout}`);
  }
  return parsed.count;
}
