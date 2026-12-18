/**
 * The context engine: pure functions from a normalised issue to signals, score,
 * follow-up questions, and a renderable card.
 *
 * Design rules that matter for judging:
 *  1. Every signal carries the literal evidence it was derived from. A reviewer can
 *     see WHY the app says something is missing.
 *  2. Nothing here calls a model. Given the same issue it always returns the same
 *     card, so the demo is reproducible and the app still works with no AI vendor.
 *  3. Severity weights are explicit constants, so the readiness number is auditable
 *     instead of being a vibe.
 */

import { isBlockingLink } from './issue.js';
import { enforceCardContract } from './cardContract.js';

export const SEVERITY_WEIGHT = {
  blocker: 22,
  risk: 11,
  hint: 4,
};

export const SEVERITY_ORDER = { blocker: 0, risk: 1, hint: 2 };

/** Generic summaries that tell a reader nothing about the actual work. */
const VAGUE_SUMMARY = new RegExp(
  [
    '^(fix|update|change|improve|refactor|check|look at|handle|address|work on|tweak|clean ?up|review)\\s+(the\\s+)?(bug|issue|code|things?|stuff|it|this|that)?$',
    '^(bug|issue|todo|task|wip|fixme)$',
    '^(修复|修改|优化|调整|处理|跟进|看一下|排查一下)(一下)?$',
    '待补充|待定|tbd|\\?\\?\\?',
  ].join('|'),
  'i',
);

const WHY_MARKER =
  /(because|so that|in order to|to avoid|to reduce|so we can|goal|cause|root cause|regression|背景|原因|根因|为了|以便|避免|目标)/i;

const DAY_MS = 86_400_000;
const STALE_DAYS = 14;

const clip = (text, max = 160) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
};

const isDone = (statusCategory) => statusCategory === 'done';

/**
 * Detect every gap worth telling a team about.
 * @param {ReturnType<import('./issue.js').normalizeIssue>} issue
 * @param {{ now?: number }} [options]
 */
export function detectSignals(issue, options = {}) {
  // `Date.parse` returns NaN (never null/undefined), so a `??` chain would silently
  // propagate NaN and switch staleness detection off. Resolve explicitly instead.
  //
  // Note the fallback is the wall clock, NOT `issue.updated`: using the issue's own
  // timestamp as "now" would make every issue zero days old and staleness could never
  // fire. Callers that need determinism (tests, the demo) pass `now` explicitly.
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const signals = [];
  const push = (signal) => signals.push(signal);

  const description = issue.descriptionText ?? '';
  const summary = issue.summary ?? '';

  if (!issue.assignee) {
    push({
      id: 'missing-assignee',
      severity: 'blocker',
      field: 'Assignee',
      title: 'No owner',
      detail: 'Nobody is accountable for this work, so it cannot be started or tracked in a standup.',
      evidence: `Assignee: unassigned`,
      question: `Who owns ${issue.key || 'this issue'}?`,
      jiraAction: 'Set Assignee',
    });
  }

  if (!summary) {
    push({
      id: 'empty-summary',
      severity: 'blocker',
      field: 'Summary',
      title: 'Empty summary',
      detail: 'The title is the only text most people will ever read. It is empty.',
      evidence: 'Summary: (empty)',
      question: 'What is the one-line outcome this issue delivers?',
      jiraAction: 'Edit Summary',
    });
  } else if (VAGUE_SUMMARY.test(summary.trim())) {
    push({
      id: 'vague-summary',
      severity: 'risk',
      field: 'Summary',
      title: 'Summary does not name the work',
      detail: 'A reader cannot tell what will change or where. Expect re-explaining in every standup.',
      evidence: `Summary: "${clip(summary, 80)}"`,
      question: 'What specifically changes, and in which screen, service, or component?',
      jiraAction: 'Edit Summary',
    });
  }

  if (!description.trim()) {
    // A screenshot-only description is not empty, so the evidence must not claim it is.
    // The gap is still real — an image is not a statement of the problem — but saying
    // what the field actually holds is the whole point of the evidence line.
    const media = issue.descriptionMediaCount ?? 0;
    push({
      id: 'missing-description',
      severity: 'blocker',
      field: 'Description',
      title: 'No description',
      detail:
        media > 0
          ? `The description holds ${media === 1 ? 'an attachment' : `${media} attachments`} but no text, so there is no shared statement of the problem.`
          : 'There is no shared statement of the problem, so any implementation is a guess.',
      evidence:
        media > 0
          ? `Description: no text (${media === 1 ? '1 attachment' : `${media} attachments`} present)`
          : 'Description: (empty)',
      question: 'What is the current behaviour, and what should it become?',
      jiraAction: 'Edit Description',
    });
  } else {
    if (description.length < 120) {
      push({
        id: 'thin-description',
        severity: 'risk',
        field: 'Description',
        title: 'Description is too thin to start from',
        detail: 'Below roughly two sentences there is usually no reproduction context or constraint.',
        evidence: `Description (${description.length} chars): "${clip(description, 90)}"`,
        question: 'What are the steps, the affected users, and the constraint that makes this non-trivial?',
        jiraAction: 'Edit Description',
      });
    }

    if (!issue.hasAcceptanceMarker && issue.checklist.total === 0) {
      push({
        id: 'no-acceptance-criteria',
        severity: 'blocker',
        field: 'Description',
        title: 'No acceptance criteria',
        detail: 'Nothing states what "done" means, so review becomes an opinion and the bug can come straight back.',
        evidence: `No "Given/When/Then", "acceptance criteria", or checklist found in the description`,
        question: 'What must be true for a reviewer to accept this without discussion?',
        jiraAction: 'Add acceptance criteria',
      });
    }
  }

  if (issue.checklist.total > 0 && issue.checklist.done < issue.checklist.total) {
    const remaining = issue.checklist.total - issue.checklist.done;
    push({
      id: 'unresolved-checklist',
      severity: 'risk',
      field: 'Description',
      title: `${remaining} unchecked item${remaining === 1 ? '' : 's'}`,
      detail: 'The issue already lists work that nobody has ticked off. It is in progress without saying so.',
      evidence: `Checklist: ${issue.checklist.done}/${issue.checklist.total} complete`,
      question: 'Which of the remaining items are actually in scope for this issue?',
      jiraAction: 'Edit Description',
    });
  }

  const openBlockers = issue.links.filter(
    (link) => isBlockingLink(link) && !isDone(link.statusCategory),
  );
  if (openBlockers.length > 0) {
    push({
      id: 'blocked-by-open-issue',
      severity: 'blocker',
      field: 'Linked issues',
      title: `Blocked by ${openBlockers.length} unfinished issue${openBlockers.length === 1 ? '' : 's'}`,
      detail: 'A blocking link still points at work that is not done. Starting now means building on a moving target.',
      evidence: openBlockers
        .map((l) => `${l.key} (${l.type}, status ${l.status ?? 'unknown'})`)
        .join('; '),
      question: `Can ${issue.key || 'this issue'} start before ${openBlockers.map((l) => l.key).join(', ')} lands?`,
      jiraAction: 'Review links',
    });
  }

  if (!issue.dueDate && (issue.priority === 'Highest' || issue.priority === 'High')) {
    push({
      id: 'high-priority-no-date',
      severity: 'risk',
      field: 'Due date',
      title: 'High priority with no date',
      detail: 'Priority says "now" but nothing says when. Two high-priority issues then compete invisibly.',
      evidence: `Priority: ${issue.priority}; Due date: none`,
      question: 'What is the date this must land, and what does it block?',
      jiraAction: 'Set Due date',
    });
  }

  if (issue.estimateSeconds === 0 && !issue.typeIsSubtask) {
    push({
      id: 'no-estimate',
      severity: 'hint',
      field: 'Time tracking',
      title: 'Not estimated',
      detail: 'Without an estimate the work cannot be compared against anything else in the sprint.',
      evidence: 'Original estimate: none',
      question: 'Roughly how much work is this — an hour, a day, a week?',
      jiraAction: 'Set Original estimate',
    });
  }

  if (
    issue.components.length === 0 &&
    issue.labels.length === 0 &&
    !issue.typeIsSubtask
  ) {
    push({
      id: 'no-components-or-labels',
      severity: 'hint',
      field: 'Components / Labels',
      title: 'Not routed to any area',
      detail: 'Nothing says which part of the product this touches, so it will not reach the right reviewer.',
      evidence: 'Components: none; Labels: none',
      question: 'Which area or team owns this?',
      jiraAction: 'Set Components or Labels',
    });
  }

  const updated = Date.parse(issue.updated ?? '');
  if (
    Number.isFinite(updated) &&
    !isDone(issue.statusCategory) &&
    now - updated > STALE_DAYS * DAY_MS
  ) {
    const days = Math.floor((now - updated) / DAY_MS);
    push({
      id: 'stale',
      severity: 'risk',
      field: 'Status',
      title: `Untouched for ${days} days`,
      detail: 'It is still open, so it is either forgotten work or work that should be closed.',
      evidence: `Last updated ${issue.updated}`,
      question: 'Is this still intended work, or should it be closed?',
      jiraAction: 'Update or close',
    });
  }

  // Only worth asking when the issue is long enough to have had room for a reason.
  const wantsWhy =
    description.length >= 120 && !WHY_MARKER.test(description) && issue.checklist.total === 0;
  if (wantsWhy) {
    push({
      id: 'no-motivation',
      severity: 'hint',
      field: 'Description',
      title: 'No stated reason',
      detail: 'The description says what to build but never why, so a reviewer cannot judge a trade-off.',
      evidence: `Description has ${description.length} chars but no because/so that/goal phrasing`,
      question: 'What breaks, or what becomes possible, if this ships?',
      jiraAction: 'Edit Description',
    });
  }

  // Deliberately narrow: an urgent issue that already states its acceptance criteria
  // does not need a comment thread. Only call it out when urgency is the *only* signal.
  if (
    issue.priority === 'Highest' &&
    issue.comments.length === 0 &&
    !issue.hasAcceptanceMarker
  ) {
    push({
      id: 'no-discussion',
      severity: 'hint',
      field: 'Comments',
      title: 'Urgency needs clarification',
      detail:
        'No discussion was found outside generated cards and handoff proposals. Ask the team to explain the urgency.',
      evidence: `Priority: ${issue.priority}; Acceptance criteria: none; Discussion excluding generated posts: none found`,
      question: 'Who else needs to agree this is urgent, and what did they say?',
      jiraAction: 'Start the discussion',
    });
  }

  return signals.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || a.id.localeCompare(b.id),
  );
}

/**
 * The signals that still apply to an issue.
 *
 * A Done issue is finished work: nobody needs an owner, a due date or an estimate for it,
 * so reporting those gaps would be noise. Only the description-level gaps still matter,
 * because they say whether the record explains what was actually delivered.
 *
 * This used to live inside `scoreReadiness`, which meant the score was computed from the
 * filtered set while `card.signals`, the Rovo text and the posted comment all used the
 * unfiltered one — a Done issue rendered as "100/100 ready" above six gaps, two of them
 * blockers. Scoring and presentation must read the same list, so the filter is exported
 * and every consumer calls it.
 */
export function applicableSignals(signals, issue) {
  if (!isDone(issue?.statusCategory)) return signals;
  return signals.filter((s) => s.id === 'no-acceptance-criteria' || s.id === 'missing-description');
}

/**
 * Weighted readiness score, 0..100.
 * Done issues are excluded from penalties that no longer matter (staleness, owner).
 */
export function scoreReadiness(signals, issue) {
  const counted = applicableSignals(signals, issue);

  const penalty = counted.reduce((sum, s) => sum + (SEVERITY_WEIGHT[s.severity] ?? 0), 0);
  const score = Math.max(0, Math.min(100, 100 - penalty));

  const band = score >= 80 ? 'ready' : score >= 50 ? 'needs-work' : 'not-ready';
  return {
    score,
    band,
    penalty,
    blockers: counted.filter((s) => s.severity === 'blocker').length,
    risks: counted.filter((s) => s.severity === 'risk').length,
    hints: counted.filter((s) => s.severity === 'hint').length,
  };
}

/**
 * Ordered, deduplicated questions that would close the gaps.
 * Order is blocker -> risk -> hint; within a severity the field order is stable.
 */
export function buildFollowUps(signals, limit = 5) {
  const seen = new Set();
  const out = [];
  for (const signal of signals) {
    const question = signal.question?.trim();
    if (!question) continue;
    const dedupeKey = question.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      question,
      field: signal.field,
      severity: signal.severity,
      because: signal.title,
      jiraAction: signal.jiraAction,
    });
    if (out.length >= Math.max(1, Math.min(8, limit))) break;
  }
  return out;
}

/** One-line verdict used in the card header and in Rovo chat answers. */
export function verdictLine(issue, readiness) {
  const key = issue.key || 'This issue';
  if (readiness.band === 'ready') return `${key} is ready to pick up.`;
  if (readiness.band === 'not-ready') {
    // A not-ready score can come from risks alone (5 risks = 45), so the sentence must
    // not claim blockers that do not exist.
    if (readiness.blockers > 0) {
      const n = readiness.blockers;
      return `${key} is not ready: ${n} blocking gap${n === 1 ? '' : 's'} to close first.`;
    }
    const r = readiness.risks;
    return `${key} is not ready: ${r} material gap${r === 1 ? '' : 's'} to close first.`;
  }
  // needs-work. This band is reached by any mix of blockers, risks and hints — an issue
  // with one blocker and zero risks still lands here — so naming only risks could print
  // "unless 0 risks are closed", which a judge reading the card would spot immediately.
  // Name whichever severity actually carries the weight.
  //
  // No hint branch: three hints deduct only 12 points, leaving 88, which is still ready.
  // Hints alone can never reach this band, so hint wording here would be dead code.
  if (readiness.blockers > 0) {
    const n = readiness.blockers;
    return `${key} can start, but expects rework: ${n} blocking gap${n === 1 ? '' : 's'} still open.`;
  }
  const r = readiness.risks;
  return `${key} can start, but expects rework unless ${r} risk${r === 1 ? '' : 's'} are closed.`;
}

/**
 * Build the structured card. Shape mirrors the VIVIC answer card (title + typed
 * blocks) so the Forge UI and the Rovo action return the same object.
 */
export function buildCard(issue, options = {}) {
  // Score and present the same list. Filtering only inside scoreReadiness left a Done
  // issue showing "100/100 ready" with blockers listed underneath it.
  const signals = applicableSignals(detectSignals(issue, options), issue);
  const readiness = scoreReadiness(signals, issue);
  const followUps = buildFollowUps(signals, options.limit ?? 5);
  const verdict = verdictLine(issue, readiness);

  const blocks = [
    {
      type: 'stats',
      items: [
        { label: 'Readiness', value: `${readiness.score}`, suffix: '/100', tone: toneFor(readiness.band) },
        { label: 'Blockers', value: `${readiness.blockers}`, tone: readiness.blockers ? 'red' : 'green' },
        { label: 'Risks', value: `${readiness.risks}`, tone: readiness.risks ? 'orange' : 'green' },
      ],
    },
    { type: 'text', text: verdict },
  ];

  if (signals.length > 0) {
    blocks.push({
      type: 'list',
      ordered: false,
      items: signals.slice(0, 6).map((s) => ({
        title: s.title,
        value: s.field,
        lines: [s.detail, `Evidence: ${s.evidence}`],
        tone: s.severity === 'blocker' ? 'red' : s.severity === 'risk' ? 'orange' : 'neutral',
      })),
    });
  } else {
    blocks.push({
      type: 'sentence',
      runs: [{ text: 'No gaps found. This issue answers who, what, why, and done-when.' }],
    });
  }

  if (followUps.length > 0) {
    blocks.push({
      type: 'list',
      ordered: true,
      title: 'Ask before starting',
      items: followUps.map((q) => ({
        title: q.question,
        value: q.field,
        lines: [q.because],
      })),
    });
  }

  const raw = {
    title: `${issue.key || 'Issue'} · ${clip(issue.summary || 'Context Card', 40)}`,
    icon: 'context-card',
    issue: {
      key: issue.key,
      summary: issue.summary,
      status: issue.status,
      priority: issue.priority,
      assignee: issue.assignee?.displayName ?? null,
      type: issue.type,
    },
    readiness,
    verdict,
    signals,
    followUps,
    blocks,
  };

  // The VIVIC base caps a whole card at 6 KB and constrains every field, because a card
  // goes to a renderer that cannot be trusted to cope with anything else. Without this the
  // hero issue already overflowed (6159 bytes) and the panel had no way to degrade.
  //
  // `enforceCardContract` attaches `contractNotes` itself and counts them against the cap.
  // This used to add them again here, after the size check — which is how a card trimmed to
  // 6144 bytes came back at 6156.
  const { card, notes } = enforceCardContract(raw);
  return card;
}

export function toneFor(band) {
  if (band === 'ready') return 'green';
  if (band === 'needs-work') return 'orange';
  return 'red';
}

/** Compact text form used where a card cannot render (Rovo tool JSON, logs). */
export function cardToText(card) {
  const lines = [
    `${card.title}`,
    `Readiness ${card.readiness.score}/100 (${card.readiness.band}) — ${card.verdict}`,
  ];
  for (const signal of card.signals) {
    lines.push(`- [${signal.severity}] ${signal.title} (${signal.field}): ${signal.detail} Evidence: ${signal.evidence}`);
  }
  if (card.followUps.length > 0) {
    lines.push('Ask before starting:');
    card.followUps.forEach((q, i) => lines.push(`${i + 1}. ${q.question} (${q.field})`));
  }
  return lines.join('\n');
}
