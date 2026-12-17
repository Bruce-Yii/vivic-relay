import { generatedComment } from './generatedComments.js';
/**
 * Normalise a raw Jira REST issue payload into the flat shape the signal engine
 * wants. Everything downstream is pure and unit-tested against this shape, so a
 * REST field rename shows up in exactly one place.
 */

import { adfToText, countChecklistItems, countMediaNodes } from './adf.js';

const AC_MARKERS = [
  /acceptance criteri/i,
  /definition of done/i,
  /\bgiven\b[\s\S]{0,80}\bwhen\b[\s\S]{0,80}\bthen\b/i,
  /验收标准|验收条件|完成标准/,
  /^ac:/im,
];

/**
 * Accept "PROJ-12", "proj-12", a /browse/ URL, or a key pasted with a query string
 * or fragment ("PROJ-12?focus=comment", "PROJ-12#comment-2"). Pasting from a browser
 * is the common case, so junk suffixes are stripped rather than rejected.
 */
export function resolveIssueKey(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  const fromUrl = /\/browse\/([A-Za-z][A-Za-z0-9_]*-\d+)/.exec(raw);
  if (fromUrl) return fromUrl[1].toUpperCase();
  const key = /^([A-Za-z][A-Za-z0-9_]*)-\d+(?:[?#].*)?$/.exec(raw);
  if (!key) return null;
  const cut = raw.search(/[?#]/);
  return (cut === -1 ? raw : raw.slice(0, cut)).toUpperCase();
}

/** Accept "PROJ" or a project URL. */
export function resolveProjectKey(input) {
  const raw = typeof input === 'string' ? input.trim() : '';
  if (!raw) return null;
  const fromBrowse = /\/projects\/([A-Za-z][A-Za-z0-9_]*)/.exec(raw);
  if (fromBrowse) return fromBrowse[1].toUpperCase();
  const plain = /^([A-Za-z][A-Za-z0-9_]{0,20})$/.exec(raw);
  return plain ? raw.toUpperCase() : null;
}

export function hasAcceptanceMarker(text) {
  return AC_MARKERS.some((re) => re.test(text));
}

/**
 * Coerce a Jira text field to a string.
 *
 * `??` only guards null and undefined, so a summary that arrives as a number, an object
 * or an array reached `.trim()` and threw `is not a function` — an internal error string
 * that the panel and the Rovo agent would both have shown to the user verbatim. Jira
 * itself never returns these, but a custom field mapping or a Server compatibility layer
 * can, and a judge who hits it sees a stack fragment instead of a card.
 */
function textField(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  // An object or array is not text; reading it would produce "[object Object]".
  return '';
}

function person(value) {
  if (!value || typeof value !== 'object') return null;
  return {
    accountId: value.accountId ?? null,
    displayName: value.displayName ?? null,
  };
}

function normaliseLink(link) {
  if (!link || typeof link !== 'object') return null;
  const outward = link.outwardIssue;
  const inward = link.inwardIssue;
  const target = outward ?? inward;
  if (!target || !target.key) return null;
  return {
    key: String(target.key).toUpperCase(),
    summary: target.fields?.summary ?? '',
    status: target.fields?.status?.name ?? null,
    statusCategory: target.fields?.status?.statusCategory?.key ?? null,
    direction: outward ? 'outward' : 'inward',
    type: link.type?.name ?? 'relates to',
    typeInward: link.type?.inward ?? null,
    typeOutward: link.type?.outward ?? null,
  };
}

/**
 * @param {any} raw Jira REST issue object (with fields + optional comments array)
 * @param {{ comments?: any[] }} extra
 */
export function normalizeIssue(raw, extra = {}) {
  const fields = raw?.fields ?? {};
  const descriptionAdf = fields.description ?? null;
  const descriptionText = adfToText(descriptionAdf);
  const checklist = countChecklistItems(descriptionAdf, descriptionText);
  const mediaCount = countMediaNodes(descriptionAdf);

  const comments = (extra.comments ?? []).filter(c => !generatedComment(c?.body)).map((c) => ({
    id: c.id ?? null,
    author: c.author?.displayName ?? 'unknown',
    created: c.created ?? null,
    body: adfToText(c.body),
  }));

  return {
    id: raw?.id ?? null,
    key: String(raw?.key ?? '').toUpperCase(),
    summary: textField(fields.summary).trim(),
    type: fields.issuetype?.name ?? 'Task',
    typeIsSubtask: Boolean(fields.issuetype?.subtask),
    status: fields.status?.name ?? 'Unknown',
    statusCategory: fields.status?.statusCategory?.key ?? 'undefined',
    priority: fields.priority?.name ?? null,
    assignee: person(fields.assignee),
    reporter: person(fields.reporter),
    labels: Array.isArray(fields.labels) ? fields.labels.filter(Boolean) : [],
    components: Array.isArray(fields.components)
      ? fields.components.map((c) => c?.name).filter(Boolean)
      : [],
    dueDate: fields.duedate ?? null,
    estimateSeconds:
      typeof fields.timetracking?.originalEstimateSeconds === 'number'
        ? fields.timetracking.originalEstimateSeconds
        : 0,
    created: fields.created ?? null,
    updated: fields.updated ?? null,
    descriptionText,
    descriptionAdf,
    descriptionMediaCount: mediaCount,
    checklist,
    hasAcceptanceMarker: hasAcceptanceMarker(descriptionText),
    comments: comments.sort((a, b) => String(a.created).localeCompare(String(b.created))),
    links: (Array.isArray(fields.issuelinks) ? fields.issuelinks : [])
      .map(normaliseLink)
      .filter(Boolean),
    parentKey: fields.parent?.key ? String(fields.parent.key).toUpperCase() : null,
    projectKey: fields.project?.key ? String(fields.project.key).toUpperCase() : null,
  };
}

/**
 * True when this issue cannot proceed until the *linked* issue is done.
 *
 * Direction matters and is easy to get wrong: a "Blocks" link type carries both
 * "blocks" (outward) and "is blocked by" (inward), so testing the type name alone
 * reports the blocker as the blocked. Only an *inward* link can block this issue.
 *
 * `direction === 'inward'` means the linked issue is the one named by the link's inward
 * phrasing — i.e. "PROJ-9 is blocked by this issue" only when we look at the outward
 * issue. For an inward link, Jira describes it as "this issue is blocked by X".
 */
export function isBlockingLink(link) {
  if (!link) return false;
  // An outward link means *this* issue blocks the other one: never "blocked by".
  if (link.direction !== 'inward') return false;
  const inwardText = String(link.typeInward ?? '').toLowerCase();
  if (/block/.test(inwardText)) return true;
  // Link types without inward wording (custom types): treat the type name as blocking.
  return /block/.test(String(link.type ?? '').toLowerCase());
}
