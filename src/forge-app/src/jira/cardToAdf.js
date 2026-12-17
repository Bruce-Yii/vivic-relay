/**
 * Convert a context card into Atlassian Document Format so it can be posted as a
 * comment. Kept separate from the card engine: the engine should not know that Jira
 * exists.
 */

const TONE_EMOJI = {
  red: '🔴',
  orange: '🟠',
  green: '🟢',
  neutral: '⚪',
  accent: '🔵',
  blue: '🔵',
};

const text = (value, marks) => ({
  type: 'text',
  text: String(value),
  ...(marks ? { marks } : {}),
});

const paragraph = (...content) => ({ type: 'paragraph', content: content.flat().filter(Boolean) });

const heading = (level, value) => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
});

const bulletList = (items) => ({
  type: 'bulletList',
  content: items.map((item) => ({
    type: 'listItem',
    content: Array.isArray(item) ? item : [paragraph(item)],
  })),
});

const orderedList = (items) => ({
  type: 'orderedList',
  content: items.map((item) => ({
    type: 'listItem',
    content: Array.isArray(item) ? item : [paragraph(item)],
  })),
});

const rule = () => ({ type: 'rule' });

const panel = (panelType, content) => ({
  type: 'panel',
  attrs: { panelType },
  content,
});

const SEVERITY_PANEL = { blocker: 'error', risk: 'warning', hint: 'info', note: 'info' };

export function cardToAdf(card) {
  const content = [
    heading(3, `Context Card — ${card.readiness.score}/100`),
    paragraph(text(card.verdict, [{ type: 'strong' }])),
    paragraph(
      text('Signal summary: ', [{ type: 'strong' }]),
      text(
        `${card.readiness.blockers} blocker(s), ${card.readiness.risks} risk(s), ${card.readiness.hints} hint(s)`,
      ),
    ),
  ];

  if (card.signals.length > 0) {
    content.push(
      rule(),
      heading(4, 'What is missing'),
      ...card.signals.map((signal) =>
        panel(SEVERITY_PANEL[signal.severity] ?? 'info', [
          paragraph(
            text(`${TONE_EMOJI[signal.severity === 'blocker' ? 'red' : signal.severity === 'risk' ? 'orange' : 'neutral']} ${signal.title}`, [
              { type: 'strong' },
            ]),
            text(`  (${signal.field})`),
          ),
          paragraph(text(signal.detail)),
          paragraph(text('Evidence: ', [{ type: 'strong' }]), text(signal.evidence, [{ type: 'code' }])),
        ]),
      ),
    );
  } else {
    content.push(
      panel('success', [
        paragraph(text('No gaps found. This issue answers who, what, why, and done-when.')),
      ]),
    );
  }

  if (card.followUps.length > 0) {
    content.push(
      rule(),
      heading(4, 'Ask before starting'),
      orderedList(
        card.followUps.map((q) => [
          paragraph(text(q.question, [{ type: 'strong' }]), text(`  → ${q.field}`)),
        ]),
      ),
    );
  }

  if (card.signals.length > 0) {
    content.push(
      rule(),
      paragraph(
        text(
          'Generated from the issue fields only — no model call, no data leaves Jira. Regenerate any time; the result is deterministic.',
          [{ type: 'em' }],
        ),
      ),
    );
  }

  return { type: 'doc', version: 1, content };
}

export { bulletList, heading, orderedList, panel, paragraph, rule, text };
