import { readFileSync, writeFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

const input = new URL('../tests/fixtures/vivic-turn.ts',import.meta.url);
const output = new URL('../src/vivic/turn.js',import.meta.url);
const normalize = file => readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const notice = '// Vivic Live · Copyright 2026 EC Studio / Vivic Live Contributors. Apache-2.0, see LICENSE.\n' +
  '// Generated from tests/fixtures/vivic-turn.ts via node scripts/compile-turn.mjs.\n';
const compiled = notice + transformSync(normalize(input),{loader:'ts',format:'esm',target:'es2022',charset:'utf8'}).code;
if (process.argv.includes('--check')) {
  if (normalize(output) !== compiled) throw Error('VIVIC turn.js drifted. Run node scripts/compile-turn.mjs');
} else writeFileSync(output,compiled);
