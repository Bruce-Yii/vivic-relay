/**
 * Frontend guard tests.
 *
 * The UI Kit components validate their `appearance` unions and throw on an unknown
 * value at render time — which in practice means the panel renders as an error box
 * during the demo. These tests read the real component prop types shipped in
 * node_modules and check that every literal we pass is a member of the union.
 *
 * If the packages are not installed this file skips rather than failing, so the app
 * remains testable from a clean checkout.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND = join(ROOT, 'src', 'frontend', 'index.jsx');
const TYPES_DIR = join(ROOT, 'node_modules', '@atlaskit', 'forge-react-types');

const hasTypes = existsSync(TYPES_DIR);
const frontendSource = readFileSync(FRONTEND, 'utf8');

/**
 * Pull the `appearance` union for a component.
 *
 * Two shapes exist in the shipped types:
 *  - Lozenge declares the union inline in its codegen file.
 *  - ProgressBar does `Pick<PlatformProps, 'appearance' | ...>`, so the union lives in
 *    the platform package (@atlaskit/progress-bar). Both are followed here, because a
 *    test that silently reads "no union" would pass while the panel crashes.
 */
function appearanceUnion(componentName) {
  const candidates = [
    join(TYPES_DIR, 'dist', 'types', 'components', '__generated__', `${componentName}.codegen.d.ts`),
    join(TYPES_DIR, 'dist', 'types', 'components', `${componentName}.codegen.d.ts`),
  ];
  const found = candidates.find(existsSync);
  if (!found) return null;
  const text = readFileSync(found, 'utf8');

  const inline = /appearance\?\s*:\s*([^;]+);/.exec(text);
  if (inline) return [...inline[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

  // Follow the platform component this props type is derived from.
  // The import is often a subpath ("@atlaskit/progress-bar/progress-bar"), so resolve
  // the package root from the first two path segments, not the whole specifier.
  const pick = /import\s+\w+\s+from\s+'(@atlaskit\/[^']+)'/.exec(text);
  if (!pick) return null;
  const [scope, pkg] = pick[1].split('/');
  const pkgTypes = join(ROOT, 'node_modules', scope, pkg, 'dist', 'types');
  if (!existsSync(pkgTypes)) return null;

  const stack = [pkgTypes];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
        continue;
      }
      if (!entry.name.endsWith('.d.ts')) continue;
      const body = readFileSync(full, 'utf8');
      const match = /appearance\?\s*:\s*([^;]+);/.exec(body);
      if (match) return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    }
  }
  return null;
}

/** Every `<Component ... appearance="value"` occurrence in the frontend. */
function appearanceUsages(source) {
  const usages = [];
  const re = /<(Lozenge|ProgressBar|Badge|Button|LoadingButton|SectionMessage|ErrorMessage)\b([\s\S]*?)\/?>/g;
  for (const m of source.matchAll(re)) {
    const [, component, props] = m;
    const inline = /appearance="([^"]+)"/.exec(props);
    if (inline) usages.push({ component, value: inline[1], source: 'literal' });
    const ref = /appearance=\{([^}]+)\}/.exec(props);
    if (ref) usages.push({ component, value: ref[1].trim(), source: 'expression' });
  }
  return usages;
}

// ---------------------------------------------------------------- structure

test('the frontend renders through ForgeReconciler', () => {
  assert.match(frontendSource, /ForgeReconciler\.render\(/);
});

test('the frontend does not reach the network directly', () => {
  // Only @forge/react and @forge/bridge are allowed; no fetch/axios/XHR in the panel.
  assert.equal(/\bfetch\s*\(/.test(frontendSource), false, 'panel must not call fetch directly');
  assert.equal(/XMLHttpRequest/.test(frontendSource), false, 'panel must not use XHR');
  assert.equal(/from\s+['"]axios['"]/.test(frontendSource), false, 'panel must not import axios');
});

test('the frontend calls only resolvers the backend defines', () => {
  const backend = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8');
  const invoked = [...frontendSource.matchAll(/invoke\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.ok(invoked.length > 0, 'expected the panel to invoke at least one resolver');
  for (const name of invoked) {
    // The backend registers handlers with `makeResolver({ name: ... })`. The earlier
    // `define('name', ...)` form matched only the class-based API, which broke when the
    // resolver moved to the named export — a real regression would have slipped through.
    assert.ok(
      new RegExp(`\\b${name}\\s*:`).test(backend),
      `panel invokes "${name}" but src/index.js never defines it`,
    );
  }
});

test('the frontend imports useProductContext from @forge/react, not @forge/bridge', () => {
  assert.match(frontendSource, /from '@forge\/react'/);
  const bridgeImport = /import\s*\{([^}]*)\}\s*from\s*'@forge\/bridge'/.exec(frontendSource);
  assert.ok(bridgeImport, 'expected a @forge/bridge import');
  assert.equal(
    /\buseProductContext\b/.test(bridgeImport[1]),
    false,
    'useProductContext is a UI Kit hook and lives in @forge/react',
  );
});

// ----------------------------------------------------------- prop validity

test('every literal Lozenge appearance is a valid Lozenge value', { skip: !hasTypes }, () => {
  const allowed = appearanceUnion('LozengeProps');
  assert.ok(allowed && allowed.length > 0, 'could not read the Lozenge appearance union');

  for (const usage of appearanceUsages(frontendSource)) {
    if (usage.component !== 'Lozenge') continue;
    if (usage.source === 'expression') continue; // resolved at runtime from the band table
    assert.ok(
      allowed.includes(usage.value),
      `Lozenge appearance "${usage.value}" is not one of ${allowed.join(', ')}`,
    );
  }
});

test('ProgressBar is never given a Lozenge-only appearance', { skip: !hasTypes }, () => {
  const allowed = appearanceUnion('ProgressBarProps');
  assert.ok(allowed && allowed.length > 0, 'could not read the ProgressBar appearance union');

  for (const usage of appearanceUsages(frontendSource)) {
    if (usage.component !== 'ProgressBar') continue;
    if (usage.source === 'expression') continue;
    assert.ok(
      allowed.includes(usage.value),
      `ProgressBar appearance "${usage.value}" is not one of ${allowed.join(', ')}`,
    );
  }
});

test('the band table only uses values ProgressBar and Lozenge accept', { skip: !hasTypes }, () => {
  const lozenge = appearanceUnion('LozengeProps') ?? [];
  const progress = appearanceUnion('ProgressBarProps') ?? [];

  const table = /const BAND_APPEARANCE = \{([\s\S]*?)\n\};/.exec(frontendSource);
  assert.ok(table, 'expected a BAND_APPEARANCE table');

  const entries = [...table[1].matchAll(/lozenge:\s*'([^']+)'[\s\S]*?progress:\s*'([^']+)'/g)];
  assert.equal(entries.length, 3, 'expected three readiness bands');

  for (const [, lozengeValue, progressValue] of entries) {
    assert.ok(
      lozenge.includes(lozengeValue),
      `band lozenge "${lozengeValue}" is not a valid Lozenge appearance`,
    );
    assert.ok(
      progress.includes(progressValue),
      `band progress "${progressValue}" is not a valid ProgressBar appearance`,
    );
  }
});

// ------------------------------------------------------- honesty of the copy

test('the panel does not claim to use an LLM', () => {
  // This is a selling point ("runs on Atlassian, no egress"), so the copy must not
  // contradict it. Check user-visible strings only, not code identifiers.
  const lower = frontendSource.toLowerCase();
  for (const word of ['gpt', 'openai', 'llm', 'anthropic', 'claude']) {
    assert.equal(
      new RegExp(`\\b${word}\\b`).test(lower),
      false,
      `panel copy mentions "${word}" but the app makes no model calls`,
    );
  }
});

// ------------------------------------------------------- reference sanity

test('the panel bundles cleanly', async () => {
  // Catches syntax errors, bad imports, and unresolvable modules. Note: a bundler does
  // NOT catch a referenced-but-undeclared variable (it assumes a global), so this test
  // does not cover that case — see the component-props test below for the subset of it
  // that actually bites us.
  const { build } = await import('esbuild');
  const result = await build({
    entryPoints: [FRONTEND],
    bundle: true,
    format: 'esm',
    platform: 'browser',
    jsx: 'automatic',
    external: ['@forge/react', '@forge/bridge', 'react', 'react-dom'],
    write: false,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  assert.ok(code.length > 1000, 'the panel bundle is suspiciously small');
  assert.match(code, /ForgeReconciler/);
});

test('every prop passed to a local component is destructured by that component', () => {
  // Catches the specific rename bug hit during development: renaming `onPosted` to
  // `onRefresh` in the signature but missing the call site leaves the child reading an
  // undefined prop — no bundler or syntax check notices.
  const signatures = new Map();
  for (const match of frontendSource.matchAll(/function\s+(\w+)\s*\(\s*\{([^}]*)\}/g)) {
    const [, name, props] = match;
    signatures.set(
      name,
      new Set(
        props
          .split(',')
          .map((p) => p.split(/[:=]/)[0].trim())
          .filter(Boolean),
      ),
    );
  }
  assert.ok(signatures.size > 0, 'expected at least one component with destructured props');

  let checked = 0;
  // `key` and `ref` are React's own props; a component never destructures them.
  const REACT_RESERVED = new Set(['key', 'ref']);
  for (const [name, declared] of signatures) {
    const callSites = [
      ...frontendSource.matchAll(new RegExp(`<${name}\\s([^>]*?)/?>`, 'g')),
    ];
    for (const [, attrs] of callSites) {
      for (const attr of attrs.matchAll(/\b([A-Za-z_$][\w$]*)\s*=/g)) {
        const prop = attr[1];
        if (REACT_RESERVED.has(prop)) continue;
        assert.ok(
          declared.has(prop),
          `<${name}> receives prop "${prop}" but its signature destructures only ` +
            `[${[...declared].join(', ')}]`,
        );
        checked += 1;
      }
    }
  }
  assert.ok(checked > 0, 'expected to check at least one prop');
});

test('every identifier imported from @forge/bridge is used', () => {
  const bridge = /import\s*\{([^}]*)\}\s*from\s*'@forge\/bridge'/.exec(frontendSource);
  assert.ok(bridge, 'expected a bridge import');
  for (const name of bridge[1].split(',').map((s) => s.trim()).filter(Boolean)) {
    // Count uses outside the import statement itself.
    const uses = (frontendSource.match(new RegExp(`\\b${name}\\b`, 'g')) ?? []).length;
    assert.ok(uses > 1, `"${name}" is imported from @forge/bridge but never used`);
  }
});
