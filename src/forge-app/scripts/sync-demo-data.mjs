/**
 * Generate DEMO-DATA.md from tests/demo-data.json.
 *
 * The markdown is what a human reads while building the Jira site; the JSON is what the
 * tests score. Keeping them as two hand-maintained copies is how the first version ended up
 * claiming "every score below is asserted" while nothing read it.
 *
 * Usage: node scripts/sync-demo-data.mjs
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { adf } from '../tests/fixtures.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = JSON.parse(readFileSync(join(ROOT, 'tests', 'demo-data.json'), 'utf8'));
const NOW = Date.parse(DATA.now);

function toPayload(entry) {
  const { descriptionText, ...rest } = entry.fields;
  return {
    id: String(10000 + entry.key.length),
    key: entry.key,
    fields: {
      ...DATA.defaults,
      ...rest,
      description: descriptionText === undefined ? (rest.description ?? null) : adf(descriptionText),
    },
  };
}

const cards = Object.fromEntries(
  DATA.issues.map((e) => [e.key, buildCard(normalizeIssue(toPayload(e)), { now: NOW })]),
);

const FIELD_LABELS = [
  ['summary', 'Summary'],
  ['description', 'Description'],
  ['assignee', 'Assignee'],
  ['priority', 'Priority'],
  ['duedate', 'Due date'],
  ['labels', 'Labels'],
  ['components', 'Components'],
  ['timetracking', 'Original estimate'],
];

const NONE = '_(leave empty)_';

function fieldValue(entry, field) {
  const raw = entry.fields[field];
  const v = raw === undefined ? DATA.defaults[field] : raw;
  if (v === null || v === undefined) return NONE;
  if (Array.isArray(v)) return v.length === 0 ? NONE : v.map((x) => `\`${x.name ?? x}\``).join(', ');
  if (field === 'timetracking') {
    return v.originalEstimateSeconds ? `\`${v.originalEstimateSeconds / 3600}h\`` : NONE;
  }
  if (field === 'assignee') return v.displayName ? `\`${v.displayName}\`` : NONE;
  if (field === 'priority') return `\`${v.name}\``;
  if (field === 'description') return '_(see the block below)_';
  return `\`${v}\``;
}

const lines = [];
const w = (s = '') => lines.push(s);

w('# Demo data — exact field values');
w();
w('> **GENERATED FILE** — produced by `scripts/sync-demo-data.mjs` from `tests/demo-data.json`.');
w('> Do not edit by hand. Change the JSON, then run `npm run sync-docs`.');
w('>');
w('> For whoever prepares the Jira site before recording. Type these values exactly.');
w('>');
w('> The video rests on a three-way contrast: **not-ready · ready · needs-work**. That only');
w('> holds if the issues are built exactly as below. Described in prose, a "well-written');
w('> issue" scores 89 instead of 100 — one unchecked checklist item costs 11 points — and');
w('> the contrast shot falls apart.');
w('>');
w('> Every score below is computed by the engine at generation time and asserted by');
w('> `tests/demo-data.test.js`, which also fails if this file drifts from the JSON.');
w();
w('## The three issues at a glance');
w();
w('| Issue | Score | Band | Role |');
w('|---|---|---|---|');
for (const entry of DATA.issues) {
  const c = cards[entry.key];
  w(`| \`${entry.key}\` | **${c.readiness.score}/100** | ${c.readiness.band} | ${entry.role} |`);
}
w();
w('Three bands, three different verdicts. That spread is what shows the scoring is');
w('arithmetic rather than a threshold that always says "bad".');
w();

for (const entry of DATA.issues) {
  const c = cards[entry.key];
  w(`## ${entry.key} — ${c.readiness.score}/100 (${c.readiness.band})`);
  w();
  w(entry.role);
  w();
  w('| Field | Value |');
  w('|---|---|');
  for (const [field, label] of FIELD_LABELS) {
    w(`| ${label} | ${fieldValue(entry, field)} |`);
  }
  if (entry.key === 'PROJ-142') {
    w(`| Link | **is blocked by** \`${DATA.blocker.key}\` (${DATA.blocker.status}) |`);
  }
  w();

  if (entry.fields.descriptionText) {
    w('Description — paste exactly:');
    w();
    w('```');
    w(entry.fields.descriptionText);
    w('```');
    w();
  }

  w(`Expected panel output: **${c.readiness.score}/100 — ${c.readiness.band}**, ` +
    `${c.readiness.blockers} blocker(s) · ${c.readiness.risks} risk(s) · ${c.readiness.hints} hint(s).`);
  w();
  if (c.signals.length > 0) {
    w('Gaps the app will report:');
    w();
    for (const s of c.signals) {
      w(`- **[${s.severity}]** ${s.title} — ${s.evidence}`);
    }
  } else {
    w('The app reports **no gaps at all** and says so in one sentence.');
  }
  w();
  w(`Verdict: *"${c.verdict}"*`);
  w();
  w('---');
  w();
}

w('## ' + DATA.blocker.key + ' — the blocker');
w();
w('| Field | Value |');
w('|---|---|');
w(`| Summary | \`${DATA.blocker.summary}\` |`);
w(`| Status | **${DATA.blocker.status}** |`);
w();
w(DATA.blocker.note);
w();
w('Link it from PROJ-142 as **blocks / is blocked by**, in the direction where PROJ-142 is');
w('the one blocked. Getting the direction backwards makes the app report nothing — it');
w('deliberately does not call an issue blocked when it is the one doing the blocking.');
w();

w('## Recording-day caveats');
w();
w('**The counts depend on how stale PROJ-142 is.** The staleness gap needs an `updated`');
w('timestamp more than 14 days old. Jira updates that field on every edit, so:');
w();
w('- Created 14+ days before recording: 3 blockers · 3 risks · 3 hints.');
w('- Created fresh on recording day: 3 blockers · **2** risks · 3 hints (no staleness gap).');
w('- Either way the score is **0/100**.');
w();
w('Create PROJ-142 first and then leave it alone. If you must edit it, the score stays 0');
w('but the "Untouched for N days" gap disappears — read the counts off the panel while');
w('recording rather than quoting a fixed number.');
w();
w('**PROJ-101 needs every checkbox ticked.** One unchecked item drops it to 89 and adds an');
w('"unchecked items" gap. This is the easiest way to break the contrast shot.');
w();
w('**PROJ-200 must not contain the words "acceptance criteria", "definition of done", or a');
w('Given/When/Then block.** Any of them satisfies the acceptance check and pushes the score');
w('into the ready band, contradicting the script. Likewise, do not add labels, components or');
w('an estimate — each one removes a gap the script refers to.');
w();

w('## Verify before recording');
w();
w('```powershell');
w('npm run verify');
w('```');
w();
w('`tests/demo-data.test.js` rebuilds all three issues from the JSON this file was generated');
w('from, asserts the scores above, and fails if this file has drifted from it.');

const out = join(ROOT, 'DEMO-DATA.md');
writeFileSync(out, lines.join('\n') + '\n', 'utf8');
console.log(`  generated DEMO-DATA.md (${DATA.issues.map((e) => `${e.key} ${cards[e.key].readiness.score}`).join(', ')})`);
