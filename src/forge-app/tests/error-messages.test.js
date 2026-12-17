/**
 * D2 — an error must never show a judge the app's internals.
 *
 * The official Design criterion asks for "a complete, coherent product experience — not
 * just a technical proof of concept", and the cheapest way to fail it is an error box that
 * reads `(fields.summary ?? "").trim is not a function`. It tells the reader nothing except
 * that the app is broken, and it advertises the implementation.
 *
 * `toErrorPayload` used to pass `error.message` through for anything it did not recognise,
 * so a TypeError from a malformed Jira field reached the panel and the Rovo agent verbatim.
 * These tests drive the real service layer with inputs that throw, and assert the user
 * never sees a function name, a file path, a stack frame or a JSON parser message.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createJiraClient } from '../src/jira/client.js';
import {
  UsageError,
  buildContextCard,
  listContextGaps,
  generateFollowUps,
  postContextCard,
  auditProjectReadiness,
} from '../src/service.js';

/** Anything that reads as an implementation detail rather than an answer. */
const LEAKY = [
  /is not a function/,
  /is not a constructor/,
  /Cannot read propert/,
  /Cannot destructure/,
  /undefined is not/,
  /null is not/,
  /Unexpected token/,
  /JSON at position/,
  /\bat \w+ \(/,
  /node_modules/,
  /\.js:\d+/,
  /\.jsx:\d+/,
  /\[context-card\]/,
  /TypeError|ReferenceError|SyntaxError|RangeError/,
];

/** A client whose every call fails in the way a broken payload or a flaky network would. */
function failingClient(failure) {
  return createJiraClient({
    route: (s) => s,
    requestJira: async () => {
      throw failure();
    },
  });
}

/** The same, but returning a response object rather than throwing. */
function respondingClient(response) {
  return createJiraClient({
    route: (s) => s,
    requestJira: async () => response(),
  });
}

const THROWERS = [
  ['a TypeError from a malformed field', () => new TypeError('(fields.summary ?? "").trim is not a function')],
  ['a TypeError about a missing property', () => new TypeError("Cannot read properties of undefined (reading 'key')")],
  ['a ReferenceError', () => new ReferenceError('issueKeyFrom is not defined')],
  ['a JSON parse failure on an HTML error page', () => new SyntaxError('Unexpected token < in JSON at position 0')],
  ['a RangeError', () => new RangeError('Invalid string length')],
  ['a plain Error with a stack in the message', () => new Error('boom\n    at buildCard (src/core/engine.js:412:9)')],
  ['a thrown string', () => 'something went wrong'],
  ['a thrown object with no message', () => ({ code: 'EPIPE' })],
  ['null', () => null],
];

for (const [label, failure] of THROWERS) {
  test(`D2: ${label} never reaches the user verbatim`, async () => {
    const client = failingClient(failure);

    // Every entry point a judge can reach, not just the panel one.
    const results = await Promise.allSettled([
      buildContextCard(client, { issueKey: 'PROJ-1' }).catch((e) => ({ thrown: e })),
      listContextGaps(client, { issueKey: 'PROJ-1' }).catch((e) => ({ thrown: e })),
      generateFollowUps(client, { issueKey: 'PROJ-1' }).catch((e) => ({ thrown: e })),
      postContextCard(client, { issueKey: 'PROJ-1' }).catch((e) => ({ thrown: e })),
      auditProjectReadiness(client, { projectKey: 'PROJ' }).catch((e) => ({ thrown: e })),
    ]);

    for (const result of results) {
      // The service layer is allowed to throw — `index.js` is what turns it into a payload,
      // and it has its own guard. What must not happen is the raw message surfacing there.
      if (result.status === 'rejected' || result.value?.thrown) continue;
      const text = JSON.stringify(result.value);
      for (const pattern of LEAKY) {
        assert.equal(pattern.test(text), false, `${label} leaked "${pattern}" in: ${text.slice(0, 300)}`);
      }
    }
  });
}

test('D2: an HTML error page does not surface a JSON parser message', async () => {
  // Jira behind a proxy returns HTML with a 502; `response.json()` then throws a SyntaxError
  // whose message is about JSON, which means nothing to the person reading the panel.
  const client = respondingClient(() => ({
    ok: false,
    status: 502,
    text: async () => '<html><body>502 Bad Gateway</body></html>',
    json: async () => {
      throw new SyntaxError('Unexpected token < in JSON at position 0');
    },
  }));

  for (const call of [
    () => buildContextCard(client, { issueKey: 'PROJ-1' }),
    () => listContextGaps(client, { issueKey: 'PROJ-1' }),
    () => auditProjectReadiness(client, { projectKey: 'PROJ' }),
  ]) {
    const result = await call().catch((error) => ({ thrown: error }));
    const text = JSON.stringify(result);
    assert.equal(/Unexpected token/.test(text), false, `leaked a parser message: ${text.slice(0, 200)}`);
  }
});

test('D2: the deliberate errors still say something useful', async () => {
  // The fix must not flatten every error into one vague sentence — a judge who typed a bad
  // key needs to be told the key is wrong, and a 404 needs to say the issue is not there.
  const client = failingClient(() => new UsageError('"nope" is not a Jira issue key. Use a key like PROJ-12.'));

  const result = await buildContextCard(client, { issueKey: 'nope' }).catch((error) => ({ thrown: error }));
  if (result.thrown) {
    assert.ok(result.thrown instanceof UsageError, 'a usage error must stay a UsageError');
    assert.match(result.thrown.message, /not a Jira issue key/);
  }
});

test('D2: an invalid issue key is rejected before any Jira call', async () => {
  let called = false;
  const client = createJiraClient({
    route: (s) => s,
    requestJira: async () => {
      called = true;
      return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
    },
  });

  await buildContextCard(client, { issueKey: 'not-a-key' }).catch(() => {});
  assert.equal(called, false, 'a malformed key must not reach Jira');
});

/**
 * The same guarantee, verified on the artefact the judge actually runs.
 *
 * `toErrorPayload` lives in src/index.js, which imports @forge/api and @forge/resolver, so
 * it cannot be imported directly in a unit test — and the service-layer tests above only
 * prove the errors are thrown, not that the payload hides them. The tests that pass while
 * `toErrorPayload` still passes `error.message` through are exactly the decorative kind
 * this project has already been bitten by, so the bundled app is driven with a malformed
 * Jira payload and the real response is inspected.
 */
test('D2: the bundled app hides an internal error from a malformed Jira payload', async () => {
  const { build } = await import('esbuild');
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { dirname, join, resolve } = await import('node:path');
  const { fileURLToPath } = await import('node:url');

  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const SCRATCH = join(ROOT, 'work');
  mkdirSync(SCRATCH, { recursive: true });
  const dir = mkdtempSync(join(SCRATCH, 'd2-'));

  try {
    // A stub Jira whose 200 response cannot be parsed — the real-world case of a proxy
    // returning an HTML error page with a success status. This is the path that actually
    // produces an unexpected error inside the bundled app: the malformed-field cases do
    // not, because T1's textField() and `raw?.fields ?? {}` already absorb them.
    writeFileSync(
      join(dir, 'stub.cjs'),
      [
        "const Module = require('node:module');",
        'const load = Module._load;',
        'Module._load = function (request, parent, isMain) {',
        "  if (request === '@forge/api') {",
        '    return {',
        '      asUser: () => ({ requestJira: async () => ({',
        '        ok: true,',
        '        status: 200,',
        '        json: async () => { throw new SyntaxError("Unexpected token < in JSON at position 0"); },',
        '        text: async () => "<html>502 Bad Gateway</html>",',
        '      }) }),',
        '      asApp: () => ({ requestJira: async () => ({ ok: false, status: 500, text: async () => "" }) }),',
        '      route: (s) => s,',
        '    };',
        '  }',
        '  if (request === "@forge/resolver") {',
        '    return { makeResolver: (defs) => async (req) => {',
        '      const fn = defs[req.call.functionKey];',
        '      return fn ? fn(req) : { ok: false };',
        '    } };',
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
        '(async () => {',
        '  const out = {};',
        '  try {',
        '    out.panel = await mod.resolver({ call: { functionKey: "getCard", payload: { issueKey: "PROJ-1" } }, context: {} });',
        '    out.action = await mod.buildContextCard({ issueKey: "PROJ-1" });',
        '  } catch (e) {',
        '    out.threw = String(e && e.message);',
        '  }',
        '  console.log(JSON.stringify(out));',
        '})();',
        '',
      ].join('\n'),
      'utf8',
    );

    await build({
      entryPoints: [join(ROOT, 'src', 'index.js')],
      bundle: true,
      format: 'cjs',
      platform: 'node',
      external: ['@forge/api', '@forge/resolver', '@forge/react', '@forge/bridge'],
      outfile: join(dir, 'bundle.cjs'),
      logLevel: 'warning',
    });

    const stdout = execFileSync(process.execPath, [join(dir, 'probe.cjs')], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 30000,
    });
    const result = JSON.parse(stdout.trim().split('\n').pop());

    assert.equal(result.threw, undefined, `the bundled app threw instead of returning a payload: ${result.threw}`);

    for (const [surface, payload] of [['panel', result.panel], ['action', result.action]]) {
      assert.equal(payload?.ok, false, `${surface} should have reported a failure, got: ${JSON.stringify(payload)}`);
      const text = JSON.stringify(payload);
      for (const pattern of LEAKY) {
        assert.equal(pattern.test(text), false, `${surface} leaked "${pattern}" to the user: ${text.slice(0, 300)}`);
      }
      assert.ok(
        typeof payload.message === 'string' && payload.message.length > 10,
        `${surface} must say something readable, got: ${JSON.stringify(payload.message)}`,
      );
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
