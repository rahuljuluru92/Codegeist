import type { AdfNode, RichText } from './types';

/**
 * A flat view of a rich-text document that keeps the structure requirement extraction needs:
 * headings, list nesting, task state, Jira's native decision items and table rows.
 */
export type BlockKind = 'heading' | 'paragraph' | 'item' | 'task' | 'decision' | 'code' | 'row';

export interface Block {
  kind: BlockKind;
  text: string;
  /** Heading level, 1-6. */
  level?: number;
  /** List nesting, 0 for top-level items. */
  depth?: number;
  /** Task list state. */
  done?: boolean;
  /** A table header row. */
  header?: boolean;
  /** A paragraph written entirely in bold, often used as a section label. */
  strong?: boolean;
}

function inlineText(node: AdfNode): string {
  switch (node.type) {
    case 'text':
      return node.text ?? '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return String(node.attrs?.text ?? '@someone');
    case 'emoji':
      return String(node.attrs?.text ?? node.attrs?.shortName ?? '');
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return String(node.attrs?.url ?? '');
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      return Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : '';
    }
    case 'status':
      return `[${String(node.attrs?.text ?? '')}]`;
    case 'placeholder':
      return '';
    default:
      return (node.content ?? []).map(inlineText).join('');
  }
}

function isStrong(node: AdfNode): boolean {
  const texts = (node.content ?? []).filter((n) => n.type === 'text' && (n.text ?? '').trim() !== '');
  return texts.length > 0 && texts.every((n) => (n.marks ?? []).some((m) => m.type === 'strong'));
}

/** Text of a list item's own paragraphs, without its nested lists. */
function ownText(node: AdfNode): string {
  return (node.content ?? [])
    .filter((c) => c.type !== 'bulletList' && c.type !== 'orderedList' && c.type !== 'taskList')
    .map((c) => (c.type === 'paragraph' || c.type === 'heading' || c.type === 'text' ? inlineText(c) : collectText(c)))
    .join(' ')
    .trim();
}

function collectText(node: AdfNode): string {
  if (node.type === 'text' || !node.content) return inlineText(node);
  return node.content.map(collectText).join(' ');
}

function walk(node: AdfNode, out: Block[], depth: number): void {
  switch (node.type) {
    case 'doc':
    case 'panel':
    case 'blockquote':
    case 'expand':
    case 'nestedExpand':
    case 'layoutSection':
    case 'layoutColumn':
    case 'bodiedExtension':
      if ((node.type === 'expand' || node.type === 'nestedExpand') && node.attrs?.title) {
        out.push({ kind: 'paragraph', text: String(node.attrs.title), strong: true });
      }
      for (const c of node.content ?? []) walk(c, out, depth);
      return;
    case 'heading':
      out.push({ kind: 'heading', text: inlineText(node).trim(), level: Number(node.attrs?.level ?? 1) });
      return;
    case 'paragraph': {
      const text = inlineText(node).trim();
      if (!text) return;
      if (text.includes('\n')) {
        // Text pasted from elsewhere often keeps its structure as line breaks inside one paragraph.
        out.push(...textToBlocks(text));
        return;
      }
      out.push({ kind: 'paragraph', text, strong: isStrong(node) });
      return;
    }
    case 'bulletList':
    case 'orderedList':
      for (const item of node.content ?? []) {
        const text = ownText(item);
        if (text) out.push({ kind: 'item', text, depth });
        for (const c of item.content ?? []) {
          if (c.type === 'bulletList' || c.type === 'orderedList' || c.type === 'taskList') walk(c, out, depth + 1);
        }
      }
      return;
    case 'taskList':
      for (const item of node.content ?? []) {
        if (item.type === 'taskList') {
          walk(item, out, depth + 1);
          continue;
        }
        const text = inlineText(item).trim();
        if (text) out.push({ kind: 'task', text, depth, done: item.attrs?.state === 'DONE' });
      }
      return;
    case 'decisionList':
      for (const item of node.content ?? []) {
        const text = inlineText(item).trim();
        if (text) out.push({ kind: 'decision', text });
      }
      return;
    case 'codeBlock':
      out.push({ kind: 'code', text: inlineText(node) });
      return;
    case 'table':
      for (const row of node.content ?? []) {
        const cells = (row.content ?? []).map((cell) => collectText(cell).replace(/\s+/g, ' ').trim());
        if (cells.some(Boolean)) {
          out.push({ kind: 'row', text: cells.join(' | '), header: (row.content ?? []).every((c) => c.type === 'tableHeader') });
        }
      }
      return;
    case 'rule':
    case 'mediaSingle':
    case 'mediaGroup':
    case 'media':
    case 'extension':
      return;
    default: {
      const text = collectText(node).trim();
      if (text) out.push({ kind: 'paragraph', text });
    }
  }
}

const BULLET = /^\s*(?:[-*•‣◦]|\d+[.)]|#)\s+(.*)$/;
const TASK = /^\s*[-*]?\s*\[([ xX])\]\s+(.*)$/;
const MD_HEADING = /^\s*(#{1,6})\s+(.*)$/;
const WIKI_HEADING = /^\s*h([1-6])\.\s+(.*)$/;

/** Reads plain text (or wiki markup) line by line into blocks. */
export function textToBlocks(text: string): Block[] {
  const out: Block[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) continue;
    let m: RegExpMatchArray | null;
    if ((m = line.match(MD_HEADING))) out.push({ kind: 'heading', text: m[2].trim(), level: m[1].length });
    else if ((m = line.match(WIKI_HEADING))) out.push({ kind: 'heading', text: m[2].trim(), level: Number(m[1]) });
    else if ((m = line.match(TASK))) out.push({ kind: 'task', text: m[2].trim(), depth: 0, done: m[1] !== ' ' });
    else if ((m = line.match(BULLET))) {
      const indent = raw.length - raw.trimStart().length;
      out.push({ kind: 'item', text: m[1].trim(), depth: Math.floor(indent / 2) });
    } else out.push({ kind: 'paragraph', text: line.trim() });
  }
  return out;
}

/** Turns a Jira rich-text value (ADF, plain text or nothing) into blocks. */
export function toBlocks(value: RichText): Block[] {
  if (!value) return [];
  if (typeof value === 'string') return textToBlocks(value);
  const out: Block[] = [];
  walk(value, out, 0);
  return out;
}

/** Plain text of blocks, one per line, for excerpts and searching. */
export function blocksToText(blocks: Block[]): string {
  return blocks
    .map((b) => {
      if (b.kind === 'heading') return `${'#'.repeat(b.level ?? 1)} ${b.text}`;
      if (b.kind === 'item') return `${'  '.repeat(b.depth ?? 0)}- ${b.text}`;
      if (b.kind === 'task') return `${'  '.repeat(b.depth ?? 0)}- [${b.done ? 'x' : ' '}] ${b.text}`;
      if (b.kind === 'decision') return `Decision: ${b.text}`;
      return b.text;
    })
    .join('\n');
}

export function richTextToPlain(value: RichText): string {
  return blocksToText(toBlocks(value));
}

/**
 * A minimal ADF document from plain text: paragraphs, "- " bullets, "## " headings, and "[decision] " lines,
 * which become Jira's native decision items. Used for demo data and comments.
 */
export function toAdf(text: string): AdfNode {
  const content: AdfNode[] = [];
  let list: AdfNode | null = null;
  let decisions: AdfNode | null = null;
  let localId = 0;
  // Jira expects decision lists and items to carry ids; random ones keep them unique across comments.
  const id = () => globalThis.crypto?.randomUUID?.() ?? `cb-${Date.now()}-${++localId}`;
  const para = (t: string): AdfNode => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] });
  for (const line of text.split('\n')) {
    const bullet = line.match(/^\s*-\s+(.*)$/);
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const decision = line.match(/^\[decision\]\s+(.*)$/i);
    if (bullet) {
      decisions = null;
      if (!list) {
        list = { type: 'bulletList', content: [] };
        content.push(list);
      }
      list.content!.push({ type: 'listItem', content: [para(bullet[1])] });
      continue;
    }
    list = null;
    if (decision) {
      if (!decisions) {
        decisions = { type: 'decisionList', attrs: { localId: id() }, content: [] };
        content.push(decisions);
      }
      decisions.content!.push({ type: 'decisionItem', attrs: { localId: id(), state: 'DECIDED' }, content: [{ type: 'text', text: decision[1] }] });
      continue;
    }
    decisions = null;
    if (heading) content.push({ type: 'heading', attrs: { level: heading[1].length }, content: [{ type: 'text', text: heading[2] }] });
    else if (line.trim()) content.push(para(line.trim()));
  }
  return { type: 'doc', version: 1, content } as unknown as AdfNode;
}
