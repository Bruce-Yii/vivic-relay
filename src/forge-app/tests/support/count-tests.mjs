/**
 * Child entry point: import every test module with `node:test` stubbed, print the count.
 *
 * Run by `test-count.mjs`. Importing registers each test without running any body, so the
 * number printed here is exactly what `node --test` reports as `tests`.
 */

import { register } from 'node:module';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

register('./stub-loader.mjs', import.meta.url);

const { registeredCount } = await import('./test-stub.mjs');

const TESTS = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const files = readdirSync(TESTS)
  .filter((name) => name.endsWith('.test.js'))
  .sort();

for (const file of files) {
  await import(pathToFileURL(join(TESTS, file)).href);
}

process.stdout.write(`${JSON.stringify({ count: registeredCount(), files: files.length })}\n`);
