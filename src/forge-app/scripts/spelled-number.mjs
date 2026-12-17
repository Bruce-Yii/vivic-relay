/**
 * The spelled-out test count: one word list, one pattern, one `spell()`.
 *
 * Shared by `scripts/sync-test-count.mjs` (which writes the number into the docs) and
 * `tests/docs.test.js` (which asserts the docs say it). They used to carry separate copies
 * and both were wrong in ways that cancelled out:
 *
 * - The script's tail alternation was `words.slice(11)` — `twelve`..`twenty` — so a bare
 *   tens word like `ninety` never matched. `one hundred ninety tests` in VIDEO-SCRIPT.md
 *   was therefore invisible to the sync script for as long as it existed, and a new test
 *   that checks the spoken number caught it.
 * - The test's own parser matched `[a-z][a-z -]*? tests`, which captures the whole clause
 *   ("pure functions with one hundred ninety") and only produced the right answer because
 *   the reducer skipped the unknown words. One stray "one" earlier in the sentence would
 *   have made it assert a number nobody wrote.
 *
 * Sharing the pattern means the test checks exactly what the script writes.
 */

const UNITS = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen',
];

const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

/** 1..9, for "two hundred" and for the unit half of "fifty-one". */
const DIGITS = UNITS.slice(0, 9);

/** A whole number below 100: "nineteen", "ninety", or "fifty-one". */
const BELOW_100 = `(?:${[...UNITS, ...TENS].join('|')}|(?:${TENS.join('|')})-(?:${DIGITS.join('|')}))`;

/** "<digit> hundred", as in "two hundred". */
const HUNDREDS = `(?:${DIGITS.join('|')}) hundred`;

/**
 * Matches a complete spelled-out count immediately before " tests".
 *
 * The alternatives are ordered longest-first so the engine takes the whole phrase in one
 * match. A pattern that could match only the tail would re-expand an already-expanded
 * phrase on a second run — that is how the voice-over once read "one hundred one hundred
 * one hundred … twenty-eight tests".
 *
 * The hyphenated form is enumerated rather than `[a-z]+-[a-z]+`: a loose pattern also
 * matches ordinary prose ("well-known tests") and would rewrite it into a number.
 */
export const SPELLED_TESTS_PATTERN =
  `\\b(?:${HUNDREDS}(?: and)? ${BELOW_100}|${HUNDREDS}|${BELOW_100}) tests\\b`;

/** A global regex for the pattern above. */
export const spelledTestsRegex = () => new RegExp(SPELLED_TESTS_PATTERN, 'gi');

/** Spell a count for prose: 251 -> "two hundred fifty-one". */
export function spell(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error(`cannot spell ${n}`);

  if (n >= 1000) {
    const thousands = Math.floor(n / 1000);
    const rest = n % 1000;
    const head = `${spell(thousands)} thousand`;
    return rest === 0 ? head : `${head} ${spell(rest)}`;
  }

  if (n >= 100) {
    // The original indexed a 10-element `tens` array with a value above 9 here and wrote
    // the literal string "undefined-three tests" into the video script, which would have
    // been read aloud in the demo. Hundreds are composed, not looked up.
    const hundreds = Math.floor(n / 100);
    const rest = n % 100;
    const head = `${DIGITS[hundreds - 1]} hundred`;
    return rest === 0 ? head : `${head} ${spell(rest)}`;
  }

  if (n < 20) return n === 0 ? 'zero' : UNITS[n - 1];
  const t = Math.floor(n / 10);
  const u = n % 10;
  return u === 0 ? TENS[t - 2] : `${TENS[t - 2]}-${DIGITS[u - 1]}`;
}

/** Parse a spelled-out count back to a number. Inverse of `spell()` for 0..999. */
export function parseSpelled(phrase) {
  const VALUE = new Map([
    ...UNITS.map((w, i) => [w, i + 1]),
    ...TENS.map((w, i) => [w, (i + 2) * 10]),
  ]);

  return String(phrase)
    .toLowerCase()
    .split(/[\s-]+/)
    .filter((w) => w && w !== 'and')
    .reduce((total, word) => {
      if (word === 'hundred') return (total || 1) * 100;
      if (word === 'thousand') return (total || 1) * 1000;
      const n = VALUE.get(word);
      return n === undefined ? total : total + n;
    }, 0);
}
