/**
 * The service layer: the only place that knows both Jira and the card engine.
 *
 * Every public function takes its Jira client as an argument, so the same code
 * backs the issue panel resolver, all five Rovo actions, and the offline tests.
 */

import { buildCard, cardToText, detectSignals, buildFollowUps, scoreReadiness, applicableSignals } from './core/engine.js';
import { normalizeIssue, resolveIssueKey, resolveProjectKey } from './core/issue.js';
import { cardToAdf } from './jira/cardToAdf.js';

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

function requireIssueKey(value, hint) {
  const key = resolveIssueKey(value);
  if (!key) {
    throw new UsageError(
      `"${String(value ?? '')}" is not a Jira issue key. ${hint ?? 'Pass a key like PROJ-123.'}`,
    );
  }
  return key;
}

function requireProjectKey(value) {
  const key = resolveProjectKey(value);
  if (!key) {
    throw new UsageError(
      `"${String(value ?? '')}" is not a Jira project key. Pass a key like PROJ.`,
    );
  }
  return key;
}

function clampInt(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

async function loadIssue(client, issueKey) {
  const { raw, comments } = await client.getIssue(issueKey);
  return normalizeIssue(raw, { comments });
}

/** Build the full card for one issue. */
export async function buildContextCard(client, { issueKey, now = Date.now(), limit = 5 } = {}) {
  const key = requireIssueKey(issueKey);
  const issue = await loadIssue(client, key);
  const card = buildCard(issue, { now, limit: clampInt(limit, 5, 1, 8) });
  return { card, issue };
}

/** Only the gaps, for "why is this not ready?" questions. */
export async function listContextGaps(client, { issueKey, now = Date.now() } = {}) {
  const key = requireIssueKey(issueKey);
  const issue = await loadIssue(client, key);
  // Same filtered list the score uses, so the gap count always matches the readiness
  // numbers above it. A Done issue used to answer "0 blockers" and then list two.
  const signals = applicableSignals(detectSignals(issue, { now }), issue);
  const readiness = scoreReadiness(signals, issue);
  return {
    issueKey: issue.key,
    summary: issue.summary,
    readiness,
    gaps: signals.map((s) => ({
      severity: s.severity,
      field: s.field,
      gap: s.title,
      detail: s.detail,
      evidence: s.evidence,
    })),
  };
}

/** The ordered questions, for "what should I ask?". */
export async function generateFollowUps(client, { issueKey, limit = 5, now = Date.now() } = {}) {
  const key = requireIssueKey(issueKey);
  const issue = await loadIssue(client, key);
  const signals = applicableSignals(detectSignals(issue, { now }), issue);
  return {
    issueKey: issue.key,
    summary: issue.summary,
    questions: buildFollowUps(signals, clampInt(limit, 5, 1, 8)),
  };
}

/** Post the card as a Jira comment. Idempotent-by-inspection: caller can re-run freely. */
export async function postContextCard(client, { issueKey, now = Date.now() } = {}) {
  const key = requireIssueKey(issueKey);
  const issue = await loadIssue(client, key);
  const card = buildCard(issue, { now });
  const commentId = await client.addComment(key, cardToAdf(card));
  return { issueKey: key, commentId, readiness: card.readiness, verdict: card.verdict };
}

/**
 * Score a whole project. Returns the worst issues first plus an aggregate, which is
 * what a team lead actually wants from a triage sweep.
 */
export async function auditProjectReadiness(
  client,
  { projectKey, limit = 25, now = Date.now() } = {},
) {
  const key = requireProjectKey(projectKey);
  const max = clampInt(limit, 25, 1, 50);
  const raws = await client.searchOpenIssues(key, max);

  const rows = raws.map((raw) => {
    // `searchOpenIssues` now returns the comments alongside each issue, so the audit scores
    // an issue exactly as the panel does. It used to pass `comments: []` and reported an
    // issue with twelve comments as "Urgent but undiscussed", four points below the panel.
    const issue = normalizeIssue(raw, { comments: raw.comments ?? [] });
    const signals = applicableSignals(detectSignals(issue, { now }), issue);
    const readiness = scoreReadiness(signals, issue);
    return {
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      assignee: issue.assignee?.displayName ?? null,
      readiness,
      topGap: signals[0]?.title ?? null,
      topQuestion: signals[0]?.question ?? null,
    };
  });

  rows.sort((a, b) => a.readiness.score - b.readiness.score || a.key.localeCompare(b.key));

  const scanned = rows.length;
  const average = scanned === 0 ? null : Math.round(rows.reduce((s, r) => s + r.readiness.score, 0) / scanned);
  const notReady = rows.filter((r) => r.readiness.band === 'not-ready').length;
  const unowned = rows.filter((r) => r.assignee === null).length;

  return {
    projectKey: key,
    scanned,
    averageReadiness: average,
    notReady,
    unowned,
    worst: rows.slice(0, 8),
  };
}

/** Compact text answers for the Rovo agent — the agent relays these. */
export function gapsToText(result) {
  if (result.gaps.length === 0) {
    return `${result.issueKey} has no context gaps. Readiness ${result.readiness.score}/100 — ready to pick up.`;
  }
  const lines = [
    `${result.issueKey} readiness ${result.readiness.score}/100 (${result.readiness.band}).`,
    `${result.readiness.blockers} blocker(s), ${result.readiness.risks} risk(s), ${result.readiness.hints} hint(s).`,
  ];
  for (const gap of result.gaps) {
    lines.push(`- [${gap.severity}] ${gap.gap} (${gap.field}) — evidence: ${gap.evidence}`);
  }
  return lines.join('\n');
}

export function questionsToText(result) {
  if (result.questions.length === 0) {
    return `${result.issueKey} needs no follow-up questions.`;
  }
  const lines = [`Questions to close ${result.issueKey}'s context gaps:`];
  result.questions.forEach((q, i) => {
    lines.push(`${i + 1}. ${q.question} (fills ${q.field}; because ${q.because})`);
  });
  return lines.join('\n');
}

export function auditToText(result) {
  if (result.scanned === 0) {
    return `No open issues found in ${result.projectKey}.`;
  }
  const lines = [
    `${result.projectKey}: ${result.scanned} open issue(s) scanned, average readiness ${result.averageReadiness}/100.`,
    `${result.notReady} not ready to start, ${result.unowned} unassigned.`,
    'Worst first:',
  ];
  for (const row of result.worst) {
    lines.push(
      `- ${row.key} (${row.readiness.score}/100): ${row.topGap ?? 'no gaps'}${row.assignee ? '' : ' — unassigned'}`,
    );
  }
  return lines.join('\n');
}

export { cardToText };
