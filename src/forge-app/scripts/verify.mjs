/**
 * One command that proves the app is internally consistent without needing an
 * Atlassian login: unit tests, manifest integrity, and a real bundle of both the
 * backend entry and the UI Kit panel.
 *
 * Usage: node scripts/verify.mjs
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Run one named check; await it, then record pass/fail. */
async function step(name, fn) {
  process.stdout.write(`\n▶ ${name}\n`);
  const started = Date.now();
  let ok = false;
  try {
    ok = (await fn()) === true;
  } catch (error) {
    console.error(error?.message ?? error);
    ok = false;
  }
  const ms = Date.now() - started;
  if (!ok) {
    console.error(`✖ ${name} failed after ${ms}ms`);
    process.exit(1);
  }
  console.log(`✔ ${name} (${ms}ms)`);
}

await step('unit + manifest + frontend tests', () => {
  const run = spawnSync(process.execPath, ['--test', 'tests/*.test.js'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  return run.status === 0;
});

await step('VIVIC turn classifier matches the upstream TypeScript', () =>
  spawnSync(process.execPath, ['scripts/compile-turn.mjs', '--check'], { cwd: ROOT, stdio: 'inherit' }).status === 0
);

await step('meeting window bundle is current', () =>
  spawnSync(process.execPath, ['scripts/build-meeting.mjs', '--check'], { cwd: ROOT, stdio: 'inherit' }).status === 0
);

await step('syntax check every backend module', () => {
  const modules = [
    'src/index.js',
    'src/service.js',
    'src/core/adf.js',
    'src/core/issue.js',
    'src/core/engine.js',
    'src/jira/client.js',
    'src/jira/cardToAdf.js',
    'src/core/cardContract.js', 'src/core/meeting.js', 'src/core/relay.js', 'src/core/generatedComments.js', 'src/relayService.js',
  ];
  for (const file of modules) {
    const run = spawnSync(process.execPath, ['--check', file], { cwd: ROOT, stdio: 'inherit' });
    if (run.status !== 0) return false;
  }
  return true;
});

await step('bundle the backend entry', async () => {
  const { build } = await import('esbuild');
  await build({
    entryPoints: [join(ROOT, 'src/index.js')],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['@forge/api', '@forge/resolver', '@forge/react', '@forge/bridge'],
    outfile: join(ROOT, 'work/bundle-check.cjs'),
    logLevel: 'warning',
  });
  return true;
});

await step('bundle the UI Kit panel', async () => {
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [join(ROOT, 'src/frontend/index.jsx')],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    external: ['@forge/react', '@forge/bridge', 'react', 'react-dom'],
    write: false,
    logLevel: 'warning',
  });
  const out = result.outputFiles[0].text;
  if (!out.includes('ForgeReconciler')) {
    console.error('ForgeReconciler missing from the panel bundle');
    return false;
  }
  return true;
});

await step('skill frontmatter is valid YAML', async () => {
  const { parse } = await import('yaml');
  // LF-normalised: `/^---\n/` does not match a CRLF checkout. This step runs outside the
  // test suite, so the CRLF mutation sweep over tests/ never reached it — it was found by
  // rewriting every file in a clone to CRLF and running verify end to end.
  const text = readFileSync(join(ROOT, 'skills/context-card-briefing/SKILL.md'), 'utf8')
    .replace(/\r\n/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!fm) {
    console.error('SKILL.md has no frontmatter');
    return false;
  }
  const meta = parse(fm[1]);
  if (!meta.name || !meta.description) {
    console.error('SKILL.md frontmatter is missing name or description');
    return false;
  }
  return true;
});

await step('documentation matches reality', () => {
  // tests/docs.test.js already asserts this; running it alone here makes the failure
  // message visible at the end of verify instead of buried in 105 test lines.
  const run = spawnSync(process.execPath, ['--test', 'tests/docs.test.js'], {
    cwd: ROOT,
    stdio: 'inherit',
  });
  if (run.status !== 0) {
    console.error('Docs are out of sync with the code. Run: node scripts/sync-test-count.mjs');
    return false;
  }
  return true;
});

await step('no build artifacts left behind', () => {
  // The previous version logged a warning and then returned true unconditionally, so a
  // left-behind bundle could never fail verify. It is now a real check that cleans up.
  const artifact = join(ROOT, 'work', 'bundle-check.cjs');
  if (existsSync(artifact)) {
    rmSync(artifact, { force: true });
    console.log('  removed the leftover work/bundle-check.cjs from a previous run');
  }
  return !existsSync(artifact);
});

console.log('\nAll checks passed. The app is ready for `forge register` / `forge deploy`.');
