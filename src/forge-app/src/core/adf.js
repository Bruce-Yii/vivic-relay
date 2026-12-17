/**
 * Atlassian Document Format -> plain text.
 *
 * The card engine only ever reads text, because every signal it reports has to be
 * quotable back to the field it came from. Keeping this conversion dumb and total
 * (never throws, never returns undefined) is what makes the signals trustworthy.
 */

const BLOCK_NODES = new Set([
  'paragraph',
  'heading',
  'blockquote',
  'codeBlock',
  'listItem',
  'bulletList',
  'orderedList',
  'panel',
  'table',
  'tableRow',
  'tableCell',
  'tableHeader',
  'rule',
  'mediaSingle',
  'mediaGroup',
  'expand',
  'nestedExpand',
]);

/**
 * Count media attachments (images, files) inside an ADF document.
 *
 * An issue whose description is only a screenshot is extremely common, and `adfToText`
 * renders it as the empty string. Without this count the engine reports the gap as
 * "Description: (empty)" — a false statement about a field that is not empty. The gap
 * itself is still real (a screenshot is not a statement of the problem), but the
 * evidence has to say what is actually there.
 */
export function countMediaNodes(doc) {
  let count = 0;
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'media' || node.type === 'mediaInline') count += 1;
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);
  return count;
}

function walk(node, out) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, out);
    return;
  }

  switch (node.type) {
    case 'text':
      if (typeof node.text === 'string') out.push(node.text);
      return;
    case 'hardBreak':
      out.push('\n');
      return;
    case 'mention':
      out.push(node.attrs?.text ? `@${String(node.attrs.text).replace(/^@/, '')}` : '@someone');
      return;
    case 'emoji':
      out.push(node.attrs?.text ?? '');
      return;
    case 'inlineCard':
    case 'blockCard':
      out.push(node.attrs?.url ?? '');
      return;
    case 'taskItem':
      out.push(node.attrs?.state === 'DONE' ? '[x] ' : '[ ] ');
      walk(node.content, out);
      return;
    case 'taskList':
      break;
    default:
      break;
  }

  if (node.type === 'listItem' && node.content) {
    walk(node.content, out);
  } else if (node.content) {
    walk(node.content, out);
  } else if (Array.isArray(node.items)) {
    // legacy / experimental shape
    walk(node.items, out);
  }

  if (BLOCK_NODES.has(node.type)) out.push('\n');
}

/** Convert an ADF document (or a plain string) to normalised plain text. */
export function adfToText(doc) {
  if (!doc) return '';
  if (typeof doc === 'string') return doc.replace(/\r\n/g, '\n').trim();
  const out = [];
  walk(doc, out);
  return out
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Count checkbox / acceptance-criteria style items in a description.
 *
 * Two shapes matter in practice: ADF `taskList` nodes, and hand-written "- [ ]" lines.
 * They must NOT be counted together: `adfToText` already renders task items as "[x] " /
 * "[ ] ", so counting the tree *and* the rendered text double-counts every ADF item.
 * So: if the document has task items, the tree is the only source of truth; otherwise
 * scan the text for hand-written boxes.
 */
export function countChecklistItems(doc, text = '') {
  let done = 0;
  let total = 0;

  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (node.type === 'taskItem') {
      total += 1;
      if (node.attrs?.state === 'DONE') done += 1;
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(doc);

  // ADF task items win; the rendered "[x]" prefix is not a second source of truth.
  if (total > 0) return { done, total };

  for (const line of text.split('\n')) {
    const box = /^\s*(?:[-*+]|\d+[.)])?\s*\[( |x|X)\]\s+/.exec(line);
    if (!box) continue;
    total += 1;
    if (box[1].toLowerCase() === 'x') done += 1;
  }

  return { done, total };
}
