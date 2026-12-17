// Comments are written as the current user. Match the generated document
// structure, not a user's name or an incidental mention of the app.
export const RELAY_TITLE = 'VIVIC Relay · Proposed handoff';
export const RELAY_END = 'Proposal only. No rollout or assignment was performed.';

export function generatedComment(doc) {
  if (doc?.type !== 'doc' || !Array.isArray(doc.content)) return false;
  const blocks = doc.content;
  const first = blocks[0]?.content?.[0]?.text;
  if (first === RELAY_TITLE) {
    return blocks.length === 4 && blocks.every(b => b?.type === 'paragraph') &&
      blocks[3]?.content?.[0]?.text === RELAY_END;
  }
  return blocks[0]?.type === 'heading' && /^Context Card — \d{1,3}\/100$/.test(first) &&
    blocks[1]?.type === 'paragraph' && blocks[2]?.type === 'paragraph' &&
    blocks[2]?.content?.[0]?.text === 'Signal summary: ' &&
    blocks.some(b => b?.type === 'panel');
}
