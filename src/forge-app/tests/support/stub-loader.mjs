/**
 * Resolve hook that swaps `node:test` for a counting stub.
 *
 * Registered by `count-tests.mjs` before any test module is imported, so every test file
 * sees the stub instead of the real runner.
 */

const STUB = new URL('./test-stub.mjs', import.meta.url).href;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === 'node:test') {
    return { url: STUB, shortCircuit: true, format: 'module' };
  }
  return nextResolve(specifier, context);
}
