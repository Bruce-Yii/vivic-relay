/**
 * D1 and D4 — the two boundary states a judge sees in the first second.
 *
 * D1: `useProductContext()` is asynchronous — it returns undefined on the first render and
 *     fills in after `view.getContext()` resolves. `Panel` read the issue key immediately,
 *     got undefined, and set an error state, so the panel flashed a red "Context Card could
 *     not load" before the card arrived and the `loading` branch with its spinner was
 *     unreachable dead code.
 *
 * D4: `setPosting(true)` is React state, so `isDisabled={posting}` only takes effect on the
 *     next commit. Two clicks inside one render both entered `post()` and both wrote a
 *     comment. A double-click is the most ordinary thing a judge does.
 *
 * These are source-level guards, matching how `tests/frontend.test.js` already works: the
 * failure mode is a structural one (an effect that can set an error before context
 * arrives; a guard that is state rather than a ref), and a source check catches a
 * regression the moment the code is written rather than at render time in a judge browser.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = readFileSync(join(ROOT, 'src', 'frontend', 'index.jsx'), 'utf8');

/** The body of one function, by brace matching from its declaration. */
function functionBody(name) {
  const start = new RegExp(`(?:function ${name}\\b|const ${name} = useCallback\\()`, 'm').exec(source);
  assert.ok(start, `could not find ${name} in index.jsx`);
  let depth = 0;
  let i = source.indexOf('{', start.index);
  const open = i;
  for (; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`unbalanced braces after ${name}`);
}

const panelBody = functionBody('Panel');
const postBody = functionBody('post');

// ------------------------------------------------------------------------- D1

test('D1: the panel cannot enter the error state before the product context arrives', () => {
  // The failure was: effect runs -> context is undefined -> issueKey falsy -> setState error.
  // A red error box flashes on every open, and the spinner branch never renders.
  const guard = /if \(!issueKey\)/.test(panelBody);

  if (guard) {
    // If the guard still exists, it must not be reachable while context is pending: the
    // effect has to wait for the context, or the state machine needs a pending status.
    const waitsForContext =
      /context === undefined|!context\b|context\?\.extension === undefined/.test(panelBody) &&
      /status: 'pending'|status: 'context-pending'|return;\s*\/\/ context/.test(panelBody);

    assert.ok(
      waitsForContext,
      'Panel still sets an error when issueKey is missing, but nothing distinguishes ' +
        '"context has not arrived yet" from "there is no issue". useProductContext is async, ' +
        'so the first render always has context === undefined and the panel flashes an error.',
    );
  }
});

test('D1: the loading state is reachable', () => {
  // The spinner branch existed but was dead code: the effect set an error before any
  // render could show it. A loading state that can never render is not a loading state.
  assert.match(source, /status: 'loading'/, 'the loading status must still exist');
  assert.match(source, /<Spinner/, 'the loading branch must render a spinner');

  // The branch may test `loading` alone or together with `pending`; either way it must
  // actually return the spinner rather than fall through to the card.
  const loadingBranch = /if \([^)]*'loading'[^)]*\)\s*\{[\s\S]{0,400}?return \(/.exec(source);
  assert.ok(loadingBranch, 'there must be a return for the loading status');
});

// ------------------------------------------------------------------------- D4

test('D4: posting cannot be re-entered while a post is in flight', () => {
  // `setPosting(true)` only disables the button on the next commit, so two clicks in one
  // render both reach `invoke('postCard')` and Jira receives two comments.
  const usesRefGuard = /const \w+ = useRef\(false\)/.test(source);

  assert.ok(
    usesRefGuard,
    'post() guards re-entry with React state, which does not take effect until the next ' +
      'commit. Two clicks inside one render both call invoke("postCard"). Use a ref, which ' +
      'is synchronous, or an idempotency key on the resolver.',
  );

  assert.match(
    postBody,
    /if \(\w+\.current\) return/,
    'the ref must be checked at the top of post() and return early',
  );
});

test('D4: the ref guard is released in a finally block', () => {
  // A guard that is never released leaves the button dead after a failed post.
  if (!/postingRef|isPostingRef/.test(source)) return; // reported by the test above

  assert.match(
    postBody,
    /finally \{[\s\S]{0,200}?\.current = false/,
    'the ref must be reset in `finally`, or one failure leaves the button permanently dead',
  );
});
