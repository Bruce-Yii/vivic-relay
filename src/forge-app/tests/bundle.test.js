/**
 * Verify the BUNDLED output actually loads, not just the source.
 *
 * This is the gap that let a real bug through: `@forge/resolver`'s default export breaks
 * under the Forge bundler's ESM/CJS interop, so `new Resolver()` threw
 * "out_namespaceObject is not a constructor" in the installed app while all 145 source
 * tests passed. Every other test imports `src/` directly and therefore never sees the
 * shape the bundler emits.
 *
 * These tests bundle `src/index.js` the way Forge does, stub the two Forge runtime
 * modules, and require the result — so a bundler-only failure fails here instead of in a
 * judge's browser.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// esbuild cannot write into the OS temp directory here (access denied), so the scratch
// space lives inside the project, where `.gitignore` already excludes `work/`.
const SCRATCH = join(ROOT, 'work');

/** Bundle src/index.js and run it in a child process with Forge's modules stubbed. */
function runBundled() {
  mkdirSync(SCRATCH, { recursive: true });
  const dir = mkdtempSync(join(SCRATCH, 'bundle-'));

  try {
    writeFileSync(
      join(dir, 'stub.cjs'),
      [
        "const Module = require('node:module');",
        'const load = Module._load;',
        'Module._load = function (request, parent, isMain) {',
        "  if (request === '@forge/api') {",
        '    return {',
        '      asUser: () => ({ requestJira: async () => ({ ok: false, status: 500, text: async () => "" }) }),',
        '      asApp: () => ({ requestJira: async () => ({ ok: false, status: 500, text: async () => "" }) }),',
        '      route: (s) => s,',
        '    };',
        '  }',
        '  return load.call(this, request, parent, isMain);',
        '};',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(
      join(dir, 'probe.cjs'),
      [
        "require('./stub.cjs');",
        "const mod = require('./bundle.cjs');",
        '',
        "const out = { exports: Object.keys(mod).sort() };",
        "out.resolverType = typeof mod.resolver;",
        "out.handlers = ['buildContextCard', 'listContextGaps', 'generateFollowUps', 'postContextCard', 'auditProjectReadiness']",
        "  .filter((n) => typeof mod[n] === 'function');",
        '',
        '// The Forge runtime calls a definitions handler as ({ call: { functionKey, payload }, context }).',
        "mod.resolver({ call: { functionKey: 'getCard', payload: { issueKey: 'PROJ-1' } }, context: {} })",
        "  .then((r) => { out.invoked = true; out.resultOk = r && typeof r === 'object'; })",
        "  .catch((e) => { out.invoked = false; out.error = String(e && e.message); })",
        '  .finally(() => { console.log(JSON.stringify(out)); });',
        '',
      ].join('\n'),
      'utf8',
    );

    // Bundling is async; this test function is sync-by-design so the child can run it.
    return { dir, run: () => {
      const stdout = execFileSync(process.execPath, [join(dir, 'probe.cjs')], {
        cwd: dir,
        encoding: 'utf8',
        timeout: 30000,
      });
      return JSON.parse(stdout.trim().split('\n').pop());
    } };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

test('the bundled backend exports every handler the manifest names', async () => {
  const { dir, run } = runBundled();
  try {
    await build({
      entryPoints: [join(ROOT, 'src', 'index.js')],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      external: ['@forge/api', '@forge/resolver', '@forge/react', '@forge/bridge'],
      outfile: join(dir, 'bundle.cjs'),
      logLevel: 'warning',
    });

    const out = run();

    assert.equal(out.resolverType, 'function', 'the panel resolver must survive bundling');
    // Compare as a set: the bundle emits handlers in source order, which is not a contract.
    assert.deepEqual(
      [...out.handlers].sort(),
      [
        'auditProjectReadiness',
        'buildContextCard',
        'generateFollowUps',
        'listContextGaps',
        'postContextCard',
      ],
      'every Rovo action handler must be exported from the bundle',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the bundled resolver can actually be invoked', async () => {
  const { dir, run } = runBundled();
  try {
    await build({
      entryPoints: [join(ROOT, 'src', 'index.js')],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      external: ['@forge/api', '@forge/resolver', '@forge/react', '@forge/bridge'],
      outfile: join(dir, 'bundle.cjs'),
      logLevel: 'warning',
    });

    const out = run();

    // The stub makes Jira answer 500, so the handler must return an error object rather
    // than throw. A throw here is exactly what "not a constructor" looked like.
    assert.equal(out.invoked, true, `the resolver threw when invoked: ${out.error ?? ''}`);
    assert.equal(out.resultOk, true, 'the resolver must return an object, not throw');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the bundled panel contains the Forge reconciler', async () => {
  const result = await build({
    entryPoints: [join(ROOT, 'src', 'frontend', 'index.jsx')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    external: ['@forge/react', '@forge/bridge', 'react', 'react-dom'],
    write: false,
    logLevel: 'warning',
  });

  const out = result.outputFiles[0].text;
  assert.ok(out.includes('ForgeReconciler'), 'the panel bundle must call ForgeReconciler');
  // The duplicate heading was removed because Jira renders the manifest title itself.
  assert.equal(
    /["'`]Context Card["'`]\s*\}/.test(out),
    false,
    'the panel must not render its own "Context Card" heading — Jira already shows the manifest title',
  );
});
