/**
 * Card contract — ported from the VIVIC base (`work/vivic-live/vivic-live/src/tools/card.ts`).
 *
 * VIVIC already solved the problem of an untrusted card payload reaching a renderer:
 * a declarative schema of composable readers that reject the wrong type, clip over-long
 * text at a UTF-16-safe boundary, and cap the whole card so one runaway issue cannot
 * blow up a panel or a Jira comment. The Forge port originally copied the block shape
 * and the four-block budget but left this layer behind, and the hero issue already
 * overflowed the cap (6159 bytes against 6144) with no way to degrade.
 *
 * The readers are reproduced rather than imported because the base is TypeScript built
 * for a Node realtime voice pipeline; the constraints are the part worth carrying over,
 * and `tests/card-contract.test.js` pins them against the same limits the base uses.
 *
 * The one deliberate divergence: the base THROWS on violation because a language model
 * produced the card and a bad payload is a model error worth surfacing. Here the engine
 * builds cards itself, so a violation can only come from an extreme issue, and throwing
 * would turn a long description into a panel that fails to load. This module clips and
 * degrades instead, and reports what it had to drop.
 */

export const BLOCK_TYPES = [
  'text',
  'sentence',
  'stats',
  'countdown',
  'progress',
  'stages',
  'list',
  'table',
  'links',
];

/** The base caps a whole card at 6 KB (`card.ts:248`). */
export const MAX_CARD_BYTES = 6 * 1024;

/** Field limits, same numbers as the base's readers (`card.ts:195-201, 219-236`). */
export const LIMITS = {
  title: 40,
  icon: 32,
  text: 300,
  sentenceRun: 240,
  aside: 120,
  blockTitle: 24,
  listItemTitle: 40,
  listItemValue: 80,
  listItemLine: 120,
  listItemLines: 6,
  listItems: 12,
  statLabel: 12,
  statValue: 10,
  statUnit: 6,
  statNote: 20,
  statSuffix: 20,
  statItems: 3,
};

/**
 * Clip to `max` UTF-16 units without splitting a surrogate pair.
 *
 * The base does this with `.replace(/[\uD800-\uDBFF]$/u, '')`, which drops a trailing high
 * surrogate left behind by `slice`. An emoji cut in half renders as a replacement
 * character in the panel, so the guard is worth keeping exactly as the base wrote it.
 */
export function clipUnits(value, max) {
  const source = typeof value === 'string' ? value : String(value ?? '');
  if (source.length <= max) return source;
  const part = source.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/u, '');
  return `${part}…`;
}

/** Clip and collapse whitespace — the base's `text(max)` with `preserveSpaces` off. */
export function clipText(value, max) {
  return clipUnits(String(value ?? '').replace(/\s+/g, ' ').trim(), max);
}

/**
 * Enforce the field limits on one card, returning the card plus what had to change.
 *
 * Never throws: an out-of-range field is clipped, an unknown block type is dropped, and
 * a card that is still too large is trimmed from the least important content first.
 */
export function enforceCardContract(card) {
  const notes = [];
  const out = { ...card };

  out.title = clipText(out.title, LIMITS.title);
  if (out.icon) out.icon = clipText(out.icon, LIMITS.icon);

  const blocks = [];
  for (const block of Array.isArray(out.blocks) ? out.blocks : []) {
    if (!block || typeof block !== 'object') {
      notes.push('dropped a block that was not an object');
      continue;
    }
    if (!BLOCK_TYPES.includes(block.type)) {
      notes.push(`dropped a block of unsupported type "${block.type}"`);
      continue;
    }
    blocks.push(enforceBlock(block, notes));
  }

  if (blocks.length === 0) {
    notes.push('no usable blocks remained');
    blocks.push({ type: 'text', text: 'No context available for this issue.' });
  }
  if (blocks.length > 4) {
    notes.push(`kept the first 4 of ${blocks.length} blocks (the VIVIC block budget)`);
    blocks.length = 4;
  }

  out.blocks = blocks;
  const trimmed = enforceSize(out, notes);
  if (notes.length === 0) return { card: trimmed, notes };

  // `contractNotes` rides on the card, so it counts against the cap — it used to be added
  // after the size check, which let a card trimmed to exactly 6144 bytes come back at 6156.
  //
  // The notes are diagnostics and the gaps are the product, so when they do not fit the
  // notes go: first down to the single most important one (the last, because the ladder
  // degrades further as it goes), then to none. Degrading visible content to make room for
  // a note about degrading content would be the wrong trade.
  const clipped = notes.map((n) => clipText(n, 60));
  const bytes = (card) => Buffer.byteLength(JSON.stringify(card));

  const withAll = { ...trimmed, contractNotes: clipped };
  if (bytes(withAll) <= MAX_CARD_BYTES) return { card: withAll, notes };

  const withLast = { ...trimmed, contractNotes: [clipped[clipped.length - 1]] };
  if (bytes(withLast) <= MAX_CARD_BYTES) return { card: withLast, notes };

  return { card: trimmed, notes };
}

function enforceBlock(block, notes) {
  const out = { ...block };

  if (out.type === 'text') {
    const clipped = clipText(out.text, LIMITS.text);
    if (clipped !== out.text) notes.push('clipped a text block');
    out.text = clipped;
  }

  if (out.type === 'sentence') {
    out.runs = (Array.isArray(out.runs) ? out.runs : []).slice(0, 12).map((run) => ({
      ...run,
      text: clipText(run?.text, LIMITS.sentenceRun),
    }));
    if (out.aside) out.aside = clipText(out.aside, LIMITS.aside);
  }

  if (out.type === 'stats') {
    out.items = (Array.isArray(out.items) ? out.items : []).slice(0, LIMITS.statItems).map((item) => ({
      ...item,
      label: clipText(item?.label, LIMITS.statLabel),
      value: clipUnits(item?.value, LIMITS.statValue),
      ...(item?.unit ? { unit: clipText(item.unit, LIMITS.statUnit) } : {}),
      ...(item?.note ? { note: clipText(item.note, LIMITS.statNote) } : {}),
      ...(item?.suffix ? { suffix: clipText(item.suffix, LIMITS.statSuffix) } : {}),
    }));
  }

  if (out.type === 'list') {
    if (out.title) out.title = clipText(out.title, LIMITS.blockTitle);
    const items = Array.isArray(out.items) ? out.items : [];
    if (items.length > LIMITS.listItems) {
      notes.push(`kept the first ${LIMITS.listItems} of ${items.length} list items`);
    }
    out.items = items.slice(0, LIMITS.listItems).map((item) => ({
      ...item,
      title: clipText(item?.title, LIMITS.listItemTitle),
      ...(item?.value ? { value: clipText(item.value, LIMITS.listItemValue) } : {}),
      ...(Array.isArray(item?.lines)
        ? { lines: item.lines.slice(0, LIMITS.listItemLines).map((line) => clipText(line, LIMITS.listItemLine)) }
        : {}),
    }));
    // The base requires unique ids within a list (`card.ts:203-206`); the engine does not
    // set them, so this only bites if a future caller starts to.
    const ids = out.items.map((item) => item.id).filter((id) => id !== undefined);
    if (new Set(ids).size !== ids.length) {
      notes.push('removed duplicate list item ids');
      const seen = new Set();
      out.items = out.items.filter((item) => {
        if (item.id === undefined) return true;
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
    }
  }

  if (out.type === 'table') {
    out.columns = (Array.isArray(out.columns) ? out.columns : []).slice(0, 4).map((c) => clipText(c, 10));
    out.rows = (Array.isArray(out.rows) ? out.rows : []).slice(0, 12).map((row) => {
      const cells = Array.isArray(row) ? row : (row?.cells ?? []);
      return { cells: cells.slice(0, 4).map((cell) => (cell === '' ? '' : clipText(cell, 24))) };
    });
  }

  if (out.type === 'links') {
    if (out.title) out.title = clipText(out.title, LIMITS.blockTitle);
    out.items = (Array.isArray(out.items) ? out.items : []).slice(0, 6).map((item) => ({
      ...item,
      title: clipText(item?.title, 30),
      ...(item?.note ? { note: clipText(item.note, 30) } : {}),
      ...(item?.cta ? { cta: clipText(item.cta, 12) } : {}),
    }));
  }

  return out;
}

/**
 * Trim to the byte cap, dropping the least load-bearing content first.
 *
 * Order matters: the score and the verdict carry the answer, so they are never removed.
 * Detail lines and evidence go before the gap titles, and the follow-up list goes last
 * because it is the most recoverable — a judge can always ask the agent instead.
 */
function enforceSize(card, notes) {
  const out = { ...card, blocks: card.blocks.map((b) => ({ ...b })) };

  // Measure `out`, the object actually being trimmed.
  //
  // This closure used to read `card` — the argument, never mutated — while every step below
  // trims `out`. So each `if (size() <= MAX_CARD_BYTES)` compared the ORIGINAL card against
  // the cap, concluded it was still too big, and fell through to the next step no matter
  // how much had already been removed. The degradation ladder could therefore never stop
  // early, and the cap it claims to enforce was never enforced: an issue with 200 blocking
  // links came back at 7796 bytes against a 6144 limit, with its comment ADF at 8265.
  //
  // Every test that asserted "the hero card fits" passed anyway, because the hero card is
  // small enough to fit with no trimming at all.
  const size = () => Buffer.byteLength(JSON.stringify(out));
  if (size() <= MAX_CARD_BYTES) return out;

  // 0. The `issue` snapshot is carried for the caller's convenience and is never rendered
  //    by the panel or the comment. A 5000-character summary or a 200-link issue made the
  //    card overflow through this field alone, long after every visible block had been
  //    trimmed. Clip it first — nothing the user reads is lost.
  if (out.issue && typeof out.issue === 'object') {
    out.issue = {
      ...out.issue,
      summary: clipText(out.issue.summary, LIMITS.title),
    };
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push(`clipped the unrendered issue snapshot to fit ${MAX_CARD_BYTES} bytes`);
    return out;
  }

  // 1. Drop the per-item detail lines, keeping title + field + evidence.
  for (const block of out.blocks) {
    if (block.type !== 'list') continue;
    block.items = (block.items ?? []).map((item) => ({
      ...item,
      lines: (item.lines ?? []).filter((line) => /^Evidence:/i.test(line)),
    }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push(`dropped non-evidence detail lines to fit ${MAX_CARD_BYTES} bytes`);
    return out;
  }

  // 2. Shorten the evidence quotes themselves.
  for (const block of out.blocks) {
    if (block.type !== 'list') continue;
    block.items = (block.items ?? []).map((item) => ({
      ...item,
      lines: (item.lines ?? []).map((line) => clipText(line, 60)),
    }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push(`shortened evidence quotes to fit ${MAX_CARD_BYTES} bytes`);
    return out;
  }

  // 3. Drop the follow-up question block — the agent can still produce them on demand.
  const followUpIndex = out.blocks.findIndex((b) => b.type === 'list' && b.ordered);
  if (followUpIndex !== -1) {
    out.blocks.splice(followUpIndex, 1);
    notes.push('dropped the follow-up questions to fit the size cap');
  }
  if (size() <= MAX_CARD_BYTES) return out;

  // 4. The signals array duplicates the list block but is what the Rovo action returns,
  //    so it is kept — clipped to the same evidence length as the visible list.
  if (Array.isArray(out.signals)) {
    out.signals = out.signals.map((signal) => ({
      ...signal,
      evidence: clipText(signal?.evidence, 60),
      detail: clipText(signal?.detail, 120),
    }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push('clipped the signal evidence to fit the size cap');
    return out;
  }

  // 5. Keep the score, the verdict and the gap titles only.
  out.blocks = out.blocks.filter((b) => b.type !== 'list' || !b.ordered);
  for (const block of out.blocks) {
    if (block.type !== 'list') continue;
    block.items = (block.items ?? []).map((item) => ({ title: item.title, value: item.value }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push('reduced the card to score, verdict and gap titles');
    return out;
  }

  // 6. `signals` and `followUps` are what `cardToAdf` renders into a Jira comment, and
  //    `listContextGaps` returns to the Rovo agent. Steps 3-4 trimmed the visible blocks
  //    but left these arrays at full size, so the card could still come back over the cap:
  //    an issue with 200 blocking links produced 7796 bytes against a 6144 limit, and its
  //    comment ADF 8265. The cap has to hold for the whole object or it holds for nothing.
  //
  //    Evidence is the field a reader argues with, so it survives longest; `detail` and
  //    `question` are prose that the panel already states in the visible blocks.
  if (Array.isArray(out.followUps)) {
    out.followUps = out.followUps.map((q) => ({
      ...q,
      question: clipText(q?.question, 60),
      because: clipText(q?.because, 40),
    }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push('shortened the follow-up questions to fit the size cap');
    return out;
  }

  if (Array.isArray(out.signals)) {
    out.signals = out.signals.map((signal) => ({
      id: signal?.id,
      severity: signal?.severity,
      title: clipText(signal?.title, LIMITS.blockTitle),
      field: signal?.field,
      evidence: clipText(signal?.evidence, 40),
    }));
  }
  if (size() <= MAX_CARD_BYTES) {
    notes.push('reduced each signal to its severity, title, field and a short evidence quote');
    return out;
  }

  // 7. Absolute floor. A card that still does not fit has more gaps than the cap can
  //    describe, so the gaps are capped by count rather than by length. The score, the
  //    verdict and the counts always survive, because they are the answer.
  const KEEP = 8;
  if (Array.isArray(out.signals) && out.signals.length > KEEP) {
    out.signals = out.signals.slice(0, KEEP);
    notes.push(`kept the first ${KEEP} gaps; the rest are available from the gaps action`);
  }
  if (Array.isArray(out.followUps) && out.followUps.length > 4) {
    out.followUps = out.followUps.slice(0, 4);
  }
  for (const block of out.blocks) {
    if (block.type !== 'list') continue;
    block.items = (block.items ?? []).slice(0, KEEP);
  }
  if (size() <= MAX_CARD_BYTES) return out;

  // 8. Nothing left to trim except the gap list itself. The readiness block is the
  //    product; a card with a score and no gaps is still an answer, and returning an
  //    over-cap card would be a lie about the cap being enforced.
  out.signals = [];
  out.followUps = [];
  out.blocks = out.blocks.filter((b) => b.type !== 'list');
  notes.push('dropped the gap list: the issue has more context gaps than fit in one card');

  return out;
}

/** Byte size of a card, for tests and for the panel's own diagnostics. */
export function cardBytes(card) {
  return Buffer.byteLength(JSON.stringify(card));
}
