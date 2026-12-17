/**
 * Shared fixtures. Each "bad" issue is modelled on a real Jira anti-pattern, so the
 * tests double as documentation of what the app is looking for.
 */

export const adf = (text) => ({
  type: 'doc',
  version: 1,
  content: text.split('\n').map((line) => ({
    type: 'paragraph',
    content: line ? [{ type: 'text', text: line }] : [],
  })),
});

export function jiraIssue(overrides = {}) {
  const fields = {
    summary: 'Checkout button does nothing on Safari 17',
    description: adf(
      [
        'Reported by two enterprise customers after last week\'s release.',
        '',
        'Given a user has items in the cart on Safari 17',
        'When they press "Pay now"',
        'Then the order confirmation screen should load within 2 seconds',
        '',
        'Cause: the payment SDK we upgraded drops the click handler when the page is served from our CDN.',
      ].join('\n'),
    ),
    issuetype: { name: 'Bug', subtask: false },
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    assignee: { accountId: 'acc-1', displayName: 'Dana Whitfield' },
    reporter: { accountId: 'acc-2', displayName: 'Sam Okafor' },
    labels: ['checkout', 'safari'],
    components: [{ name: 'Payments' }],
    duedate: '2026-12-19',
    timetracking: { originalEstimateSeconds: 14400 },
    created: '2026-12-10T09:00:00.000+0000',
    updated: '2026-12-14T11:30:00.000+0000',
    project: { key: 'PROJ' },
    issuelinks: [],
    ...overrides,
  };
  return { id: '10001', key: 'PROJ-101', fields };
}

/** The pathological issue: no owner, no description, no criteria, blocked, stale. */
export function badIssue() {
  return jiraIssue({
    summary: 'Fix bug',
    description: null,
    assignee: null,
    priority: { name: 'Highest' },
    duedate: null,
    labels: [],
    components: [],
    timetracking: {},
    updated: '2026-11-01T09:00:00.000+0000',
    issuelinks: [
      {
        type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        inwardIssue: {
          key: 'PROJ-88',
          fields: {
            summary: 'Upgrade payment SDK',
            status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
          },
        },
      },
    ],
  });
}

/** Nothing wrong. Used to prove the app does not invent problems. */
export function goodIssue() {
  return jiraIssue({
    summary: 'Restore Safari 17 checkout for enterprise carts',
    status: { name: 'To Do', statusCategory: { key: 'new' } },
  });
}

export const NOW = Date.parse('2026-12-15T12:00:00.000Z');
