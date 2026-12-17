/**
 * Generate the editing assets for the demo video from the REAL site data.
 *
 * Why real data and not fixtures: the demo issues now exist on the provisioned site as
 * MOBL-67/68/69, and the engine scored them there. Assets generated from fixtures would
 * quote issue keys and evidence strings that never appear on screen, so the voice-over
 * would describe a different issue than the one the viewer is looking at.
 *
 * Usage: node scripts/make-video-assets.mjs <seed-result.json>
 */

import { buildCard } from '../src/core/engine.js';
import { normalizeIssue } from '../src/core/issue.js';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'video-assets');

const seedPath = process.argv[2];
if (!seedPath) {
  console.error('Usage: node scripts/make-video-assets.mjs <seed-result.json>');
  process.exit(1);
}

const raw = JSON.parse(readFileSync(seedPath, 'utf8'));
const now = Date.now();

// The drift guards in tests/video-assets.test.js score the seed at THIS instant, not at
// `Date.now()`. The engine reports `stale` 14 days after an issue's `updated` field, so a
// guard that used the wall clock would start failing two weeks after the seed was captured
// and keep failing for ever — winners are announced 2027-02-15. Writing the instant into
// the assets makes the guard check "these files equal the engine's output for this seed",
// which is what it is for.
const generatedAt = new Date(now).toISOString();

// The issue keys are discovered from the payload, not hardcoded. Every reseed creates new
// keys (MOBL-66/67/68/69, then MOBL-70/71/72/73, …) because Jira never reuses a key, so a
// fixed list silently produces assets for issues that no longer exist.
const bySummary = (fragment) =>
  Object.entries(raw.readback).find(([, rb]) =>
    String(rb?.raw?.fields?.summary ?? '').includes(fragment),
  )?.[0];

const heroKey = bySummary('Fix bug');
const contrastKey = bySummary('Restore Safari 17');
const halfwayKey = bySummary('Add retry to the webhook');

if (!heroKey || !contrastKey || !halfwayKey) {
  console.error('could not find all three demo issues in the payload.');
  console.error(`  hero:     ${heroKey ?? 'MISSING (summary containing "Fix bug")'}`);
  console.error(`  contrast: ${contrastKey ?? 'MISSING (summary containing "Restore Safari 17")'}`);
  console.error(`  halfway:  ${halfwayKey ?? 'MISSING (summary containing "Add retry to the webhook")'}`);
  console.error(`  available: ${Object.keys(raw.readback).join(', ')}`);
  process.exit(1);
}

// The order here is the order the video visits them.
const ROLES = [
  { key: heroKey, role: 'hero', label: 'HERO' },
  { key: contrastKey, role: 'contrast', label: 'CONTRAST' },
  { key: halfwayKey, role: 'halfway', label: 'HALFWAY' },
];

mkdirSync(OUT, { recursive: true });

const cards = {};
for (const { key, role, label } of ROLES) {
  const rb = raw.readback[key];
  if (!rb) {
    console.error(`no read-back for ${key} — was the seeder run?`);
    process.exit(1);
  }
  const card = buildCard(normalizeIssue(rb.raw, { comments: rb.comments }), { now });
  card.role = role;
  card.label = label;
  card.realKey = key;
  cards[key] = card;
}

// ---------------------------------------------------------------- structured data

writeFileSync(join(OUT, 'demo-cards.json'), JSON.stringify(cards, null, 2));

// ------------------------------------------------- one readable card per issue

for (const { key, role, label } of ROLES) {
  const card = cards[key];
  const lines = [
    `${label} — ${key}`,
    '='.repeat(60),
    `Summary:  ${card.issue.summary}`,
    `Status:   ${card.issue.status}`,
    `Priority: ${card.issue.priority ?? '(none)'}`,
    `Assignee: ${card.issue.assignee ?? '(unassigned)'}`,
    '',
    `SCORE: ${card.readiness.score}/100 (${card.readiness.band})`,
    `Counts: ${card.readiness.blockers} blocker / ${card.readiness.risks} risk / ${card.readiness.hints} hint`,
    '',
    `VERDICT: ${card.verdict}`,
    '',
  ];

  if (card.signals.length === 0) {
    lines.push('NO GAPS — the panel says so in one sentence.');
  } else {
    lines.push('GAPS, in the order the panel lists them:');
    lines.push('');
    card.signals.forEach((s, i) => {
      lines.push(`${i + 1}. [${s.severity.toUpperCase()}] ${s.title}`);
      lines.push(`   Field:    ${s.field}`);
      lines.push(`   Why:      ${s.detail}`);
      lines.push(`   Evidence: ${s.evidence}`);
      lines.push('');
    });
  }

  if (card.followUps.length > 0) {
    lines.push('ASK BEFORE STARTING, in order:');
    lines.push('');
    card.followUps.forEach((q, i) => {
      lines.push(`${i + 1}. ${q.question}`);
      lines.push(`   Fills: ${q.field} — because ${q.because}`);
      lines.push('');
    });
  }

  writeFileSync(join(OUT, `${role}-card.txt`), lines.join('\n'));
}

// ------------------------------------------------------------------- captions

const heroCard = cards[heroKey];
const heroBlocker = heroCard.signals.find((s) => s.id === 'blocked-by-open-issue');
const blockerKey = heroBlocker?.evidence?.match(/([A-Z]+-\d+)/)?.[1] ?? 'UNKNOWN';
const testCount = readFileSync(join(ROOT, 'README.md'), 'utf8').match(/(\d+)\s+tests passing/)?.[1] ?? '?';

// The gap counts come from the card, not from the script. A fresh issue has no staleness
// gap, so it reads 2 risks where a two-week-old one reads 3 — a hardcoded "three risks" in
// the narration would contradict the panel on screen.
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const heroCounts =
  `${count(heroCard.readiness.blockers, 'blocker')}, ` +
  `${count(heroCard.readiness.risks, 'risk')}, ` +
  `and ${count(heroCard.readiness.hints, 'hint')}`;
const contrastScore = cards[contrastKey].readiness.score;

/** [start, end, text] — times are mm:ss, matching VIDEO-SCRIPT.md. */
const CUES = [
  ['0:00', '0:07', 'This is a Jira issue. It has a title, a priority, and a status.'],
  ['0:07', '0:13', 'It looks like work. It is not.'],
  ['0:13', '0:20', 'Nobody owns it, there is no description, and nothing says what "done" means.'],
  ['0:20', '0:28', 'Context Card reads the issue and tells you whether you could actually start it.'],
  ['0:28', '0:35', `Zero out of one hundred. ${heroCounts}.`],
  ['0:35', '0:45', 'Every single one cites the field it came from and the literal evidence.'],
  ['0:45', '0:52', 'No owner — the Assignee field is unassigned.'],
  ['0:52', '1:00', 'No description — the field is empty, so there is no statement of the problem.'],
  ['1:00', '1:10', `Blocked by ${blockerKey}, which is still open. Starting now means building on a moving target.`],
  ['1:10', '1:20', 'The summary, "Fix bug", does not name the work.'],
  ['1:20', '1:30', 'Then the questions that unblock the team — each one naming the Jira field it fills.'],
  ['1:30', '1:40', `Here is the same app on an issue that is actually ready: ${contrastScore} out of one hundred.`],
  ['1:40', '1:50', 'It does not invent problems to look useful. If it flags something, there is something there.'],
  ['1:50', '2:05', 'One click posts the whole card back to the issue as a comment.'],
  ['2:05', '2:20', 'This is the only thing the app writes. It never edits your fields.'],
  ['2:20', '2:32', 'The same engine is available as a Rovo agent, so you can ask in chat.'],
  ['2:32', '2:45', 'It picks a different tool for a different question rather than repeating itself.'],
  ['2:45', '3:05', 'The MCP tools go wider: audit a whole project, worst first.'],
  ['3:05', '3:20', 'The analysis uses no language model — no API key, same answer twice, no data leaves Atlassian.'],
  ['3:20', '3:32', `The scoring is plain arithmetic with published weights. The core is pure functions with ${testCount} tests.`],
  ['3:32', '3:40', 'Context Card. Built on Forge, for the moment before the work starts.'],
];

const stamp = (mm_ss) => {
  const [m, s] = mm_ss.split(':').map(Number);
  return `00:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},000`;
};

const srt = [];
CUES.forEach(([start, end, text], i) => {
  srt.push(String(i + 1), `${stamp(start)} --> ${stamp(end)}`, text, '');
});
writeFileSync(join(OUT, 'captions.srt'), srt.join('\n'));

// ------------------------------------------------------------- on-screen text

const caps = {
  generatedAt,
  scores: ROLES.map(({ key, role, label }) => ({
    role,
    key,
    score: cards[key].readiness.score,
    band: cards[key].readiness.band,
    onScreen: `${cards[key].readiness.score}/100 — ${cards[key].readiness.band}`,
  })),
  toolNames: ['read-context-card', 'list-context-gaps', 'audit-project-readiness'],
  blockerKey,
  testCount,
};
writeFileSync(join(OUT, 'on-screen-text.json'), JSON.stringify(caps, null, 2));

// ------------------------------------------------------------------- report

console.log('video-assets/');
console.log('  demo-cards.json     full structured card data');
console.log('  hero-card.txt       read-aloud sheet for the 0/100 issue');
console.log('  contrast-card.txt   read-aloud sheet for the 100/100 issue');
console.log('  halfway-card.txt    read-aloud sheet for the needs-work issue');
console.log('  captions.srt        21 cues, importable into any editor');
console.log('  on-screen-text.json scores and tool names that must appear');
console.log('');
for (const { key, label } of ROLES) {
  const c = cards[key];
  console.log(`  ${label.padEnd(9)} ${key}  ${c.readiness.score}/100  ${c.readiness.band}`);
}
