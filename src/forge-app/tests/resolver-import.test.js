/**
 * The resolver import shape.
 *
 * This is the bug that broke the panel in the installed app while every other test was
 * green: `@forge/resolver` v2's default-export class does not survive the Forge bundler's
 * ESM/CJS interop. `new Resolver()` threw "out_namespaceObject is not a constructor" at
 * runtime, inside the deployed app, and the issue panel could not load at all.
 *
 * A unit test cannot see that directly: it runs the source, where the interop shape differs
 * from the bundle. The first fix attempt — defensively unwrapping `.default` / `.default.default`
 * — passed its own tests and still failed in production. So these tests assert the rule that
 * actually holds: use the *named* `makeResolver` export, never the default class.
 *
 * The rule is what is checked, because it is the only thing that stays true across bundler
 * versions.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Read LF-normalised. A checkout with CRLF would otherwise break the comment stripper
// below — `.` does not match `\r`, so `//.*$` would leave the carriage return behind and
// the line would no longer look like a comment.
const source = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8').replace(/\r\n/g, '\n');

test('src/index.js imports the named makeResolver, not the default class', () => {
  assert.match(
    source,
    /import\s*\{[^}]*\bmakeResolver\b[^}]*\}\s*from\s*['"]@forge\/resolver['"]/,
    'must use the named export — the default class breaks under the bundler interop',
  );
  assert.equal(
    /import\s+Resolver(?:Import)?\s+from\s+['"]@forge\/resolver['"]/.test(source),
    false,
    'a default import of the resolver class is the exact shape that broke the installed app',
  );
});

test('the panel resolver is built with makeResolver, not `new Resolver()`', () => {
  // Strip comments first: the source explains *why* `new Resolver()` is forbidden, and a
  // naive match on the raw text trips over that explanation.
  //
  // `//.*$` only works on LF text. On a CRLF checkout the `.` stops before the carriage
  // return, the stripper leaves `\r` on the line, and the comment below is read as code —
  // this very test failed on a clean Windows clone for exactly that reason.
  const code = source
    .split('\n')
    .map((line) => line.replace(/\/\/.*$/, '').replace(/\/\*[\s\S]*?\*\//g, ''))
    .join('\n');

  assert.equal(
    /new\s+Resolver(?:Import)?\s*\(/.test(code),
    false,
    '`new Resolver()` throws out_namespaceObject is not a constructor in the bundled app',
  );
  assert.match(code, /makeResolver\s*\(\s*\{/, 'the handlers must be passed to makeResolver');
  assert.match(
    code,
    /export\s+const\s+resolver\s*=\s*makeResolver/,
    'manifest.yml references index.resolver, so the export must come from makeResolver',
  );
});

test('both panel handlers are still registered', () => {
  // The panel calls getCard on load and postCard on the button. Losing either silently
  // breaks the UI while the backend stays healthy.
  const block = source.slice(source.indexOf('makeResolver'), source.indexOf('Rovo / MCP tools'));
  assert.match(block, /\bgetCard\s*:/, 'getCard must be registered — the panel loads with it');
  assert.match(block, /\bpostCard\s*:/, 'postCard must be registered — the comment button uses it');
});

test('the resolver package really does export makeResolver as a function', async () => {
  // Guards against a future version dropping the named export this app now depends on.
  const mod = await import('@forge/resolver');
  assert.equal(typeof mod.makeResolver, 'function', 'makeResolver must be a named function export');

  // And it must behave like the handler the manifest expects.
  const handler = mod.makeResolver({
    probe: async () => ({ ok: true }),
  });
  assert.equal(typeof handler, 'function', 'makeResolver must return a handler function');
});
