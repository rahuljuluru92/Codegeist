import { blocksToText, toBlocks, type Block } from './adf';
import { clip, extractQuantities, sentences, squash } from './text';
import type { RawIssue, RichText, SourceRef } from './types';

/*
 * Reads requirements, acceptance criteria and decisions out of a work item's text, the way people actually write them:
 * an "Acceptance criteria" heading or bold label with a list, a task list, Given/When/Then scenarios, "AC1:" lines,
 * a custom field, Jira's native decision items, "Decision:" comments, and plain "must" sentences.
 */

export interface Extracted {
  text: string;
  source: SourceRef;
  done?: boolean;
  rationale?: string;
}

export interface IssueExtraction {
  /** The description without the sections already returned as criteria, scope or decisions. */
  remainder: string;
  criteria: Extracted[];
  /** True when no criteria were written as such and they were inferred from requirement-like sentences. */
  criteriaInferred: boolean;
  decisions: Extracted[];
  requirements: Extracted[];
  outOfScope: Extracted[];
}

type SectionKind = 'criteria' | 'outOfScope' | 'decisions' | 'other';

const CRITERIA_LABEL =
  /^(acceptance[\s-]+(criteria|criterion|tests?)|a\.?c\.?s?|definition[\s-]+of[\s-]+done|dod|done[\s-]+when|success[\s-]+criteria|requirements?|expected[\s-]+(behaviou?r|results?|outcomes?)|scenarios?)$/i;
const OUT_OF_SCOPE_LABEL =
  /^(out[\s-]+of[\s-]+scope|non[\s-]?goals?|not[\s-]+in[\s-]+scope|not[\s-]+included|excluded|exclusions|won'?t[\s-]+(do|have))$/i;
const DECISIONS_LABEL = /^(decisions?|decision[\s-]+log|decisions?[\s-]+made|agreed([\s-]+approach)?|adrs?|architecture[\s-]+decisions?)$/i;

const INLINE_CRITERION = /^AC[\s-]?#?(\d+)\s*[:.)\-–—]\s*(.+)$/is;
const GHERKIN = /^(scenario(?:\s+outline)?|given|when|then|and|but)\b[:\s]/i;
const DECISION_MARKER = /^\s*(?:decision|decided|agreed|resolution|final decision|adr[\s-]?\d*)\s*[:\-–—]\s*(.+)$/is;
const WE_DECIDED = /\b(we|team|product owner|po|security|architecture)\s+(?:have\s+|has\s+)?(?:decided|agreed|chose|chosen|will go with)\b/i;
const RATIONALE = /^\s*(?:reason|rationale|why|because|context)\s*[:\-–—]\s*(.+)$/is;
const CLARIFICATION = /^\s*(?:clarification|constraint|requirement|update|note)\s*[:\-–—]\s*(.+)$/is;
const MODAL =
  /\b(must|shall|needs? to|has to|have to|required|requires?|never|always|only|at (?:most|least)|no (?:more|less|later|fewer) than|up to|within|maximum|minimum|should(?! we\b))\b/i;

const MAX_REQUIREMENTS_PER_SOURCE = 8;

function cleanLabel(text: string): string {
  return text
    .replace(/^[^A-Za-z]+/, '')
    .replace(/[:：\s]+$/, '')
    .trim();
}

/** The label a block introduces, if it is a heading or a short bold or colon-ended paragraph. */
function labelOf(block: Block): string | null {
  if (block.kind === 'heading') return cleanLabel(block.text);
  if (block.kind === 'paragraph') {
    const t = block.text.trim();
    if (t.split(/\s+/).length <= 6 && (t.endsWith(':') || block.strong) && !GHERKIN.test(t)) return cleanLabel(t);
  }
  return null;
}

function classify(label: string): SectionKind {
  if (CRITERIA_LABEL.test(label)) return 'criteria';
  if (OUT_OF_SCOPE_LABEL.test(label)) return 'outOfScope';
  if (DECISIONS_LABEL.test(label)) return 'decisions';
  return 'other';
}

interface Section {
  kind: SectionKind;
  level: number;
  blocks: Block[];
}

/** Splits blocks into sections by heading or label. A deeper unknown heading stays inside a known section. */
function sectionsOf(blocks: Block[]): Section[] {
  const out: Section[] = [{ kind: 'other', level: 0, blocks: [] }];
  for (const b of blocks) {
    const label = labelOf(b);
    if (label === null) {
      out[out.length - 1].blocks.push(b);
      continue;
    }
    // Bold or colon labels rank below every real heading.
    const level = b.kind === 'heading' ? b.level ?? 1 : 7;
    const kind = classify(label);
    const current = out[out.length - 1];
    if (kind === 'other' && current.kind !== 'other' && level > current.level) continue;
    out.push({ kind, level, blocks: [] });
  }
  return out;
}

const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

/** Criteria written inside a criteria section: list items, task items, table rows, scenarios or plain lines. */
function criteriaIn(blocks: Block[]): Array<{ text: string; done?: boolean }> {
  const out: Array<{ text: string; done?: boolean }> = [];
  let scenario = -1;
  let scenarioHasSteps = false;
  for (const b of blocks) {
    if (b.kind === 'heading' || b.kind === 'code' || b.kind === 'decision') continue;
    if (b.kind === 'row') {
      if (!b.header) out.push({ text: b.text });
      continue;
    }
    const g = b.text.match(GHERKIN);
    if (g && b.kind !== 'task') {
      const keyword = g[1].toLowerCase();
      const startsNew = keyword.startsWith('scenario') || (keyword === 'given' && !(scenario === out.length - 1 && !scenarioHasSteps));
      if (startsNew || scenario < 0 || scenario !== out.length - 1) {
        out.push({ text: b.text });
        scenario = out.length - 1;
        scenarioHasSteps = !keyword.startsWith('scenario');
      } else {
        out[scenario].text += ` ${b.text}`;
        scenarioHasSteps = true;
      }
      continue;
    }
    if ((b.kind === 'item' || b.kind === 'task') && (b.depth ?? 0) > 0 && out.length > 0) {
      out[out.length - 1].text += `; ${b.text}`;
      continue;
    }
    if (b.kind === 'item' || b.kind === 'task') {
      out.push({ text: b.text, done: b.kind === 'task' ? b.done : undefined });
      continue;
    }
    if (wordCount(b.text) >= 3) out.push({ text: b.text });
  }
  return out.map((c) => ({ ...c, text: c.text.replace(INLINE_CRITERION, '$2').trim() }));
}

function gherkinAnywhere(blocks: Block[]): Array<{ text: string }> {
  const scenarios = criteriaIn(blocks.filter((b) => GHERKIN.test(b.text) && b.kind !== 'heading'));
  return scenarios.filter((s) => /\bthen\b/i.test(s.text));
}

/** Sentences that read like requirements: they use must/never/only/at most, or state an amount. */
function requirementSentences(blocks: Block[]): string[] {
  const found: Array<{ text: string; rank: number }> = [];
  for (const b of blocks) {
    if (b.kind === 'heading' || b.kind === 'code' || b.kind === 'decision' || b.kind === 'row') continue;
    for (const s of sentences(b.text)) {
      if (s.endsWith('?') || wordCount(s) < 4) continue;
      const hasAmount = extractQuantities(s).length > 0;
      const modal = MODAL.test(s);
      if (!hasAmount && !modal) continue;
      found.push({ text: clip(s, 300), rank: (hasAmount ? 2 : 0) + (/\b(must|never|shall|only)\b/i.test(s) ? 1 : 0) });
    }
  }
  return found
    .map((f, i) => ({ ...f, i }))
    .sort((a, b) => b.rank - a.rank || a.i - b.i)
    .slice(0, MAX_REQUIREMENTS_PER_SOURCE)
    .sort((a, b) => a.i - b.i)
    .map((f) => f.text);
}

interface DecisionFound {
  text: string;
  rationale?: string;
}

/** Decisions in one piece of text: native decision items, "Decision:" lines, a Decisions section, "we decided" sentences. */
function decisionsIn(blocks: Block[], wholeTextIsDecision = false): DecisionFound[] {
  const out: DecisionFound[] = [];
  const sections = sectionsOf(blocks);
  for (const section of sections) {
    for (const b of section.blocks) {
      if (b.kind === 'heading' || b.kind === 'code') continue;
      const rationale = b.text.match(RATIONALE);
      if (rationale && out.length > 0) {
        const last = out[out.length - 1];
        last.rationale = last.rationale ? `${last.rationale} ${rationale[1].trim()}` : rationale[1].trim();
        continue;
      }
      if (b.kind === 'decision') {
        out.push({ text: b.text });
        continue;
      }
      const marked = b.text.match(DECISION_MARKER);
      if (marked) {
        out.push({ text: marked[1].trim() });
        continue;
      }
      if (section.kind === 'decisions' && wordCount(b.text) >= 3 && b.kind !== 'row') {
        out.push({ text: b.text });
        continue;
      }
      if (WE_DECIDED.test(b.text)) {
        const sentence = sentences(b.text).find((s) => WE_DECIDED.test(s));
        if (sentence) out.push({ text: sentence });
      }
    }
  }
  if (wholeTextIsDecision && out.length === 0) {
    const first = blocks.find((b) => b.kind === 'paragraph' || b.kind === 'item');
    if (first) out.push({ text: first.text });
  }
  return out.map((d) => ({ text: clip(d.text, 500), rationale: d.rationale ? clip(d.rationale, 300) : undefined }));
}

function isDecisionIssue(issue: RawIssue): boolean {
  return /\b(decision|adr)\b/i.test(issue.type) || issue.labels.some((l) => /^(decision|adr|architecture-decision)$/i.test(l));
}

function dedupe<T extends { text: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = squash(i.text).replace(/[.;:,]+$/, '');
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function blocksOf(value: RichText): Block[] {
  return toBlocks(value);
}

/**
 * Everything one work item states. The focus item contributes acceptance criteria; related items contribute
 * their criteria as requirements, because they constrain the work without being its definition of done.
 */
export function extractIssue(issue: RawIssue): IssueExtraction {
  // Not issue.updated: a comment or a status change updates it, which would make the description look newer than it is.
  const writtenAt = issue.descriptionDate ?? issue.created ?? issue.updated;
  const descSource: SourceRef = { issueKey: issue.key, place: 'description', date: writtenAt };
  const blocks = blocksOf(issue.description);
  const sections = sectionsOf(blocks);

  const criteria: Extracted[] = [];
  for (const field of issue.criteriaFields) {
    const fieldBlocks = blocksOf(field.value);
    const items = criteriaIn(fieldBlocks);
    const source: SourceRef = { issueKey: issue.key, place: field.name, date: field.date ?? writtenAt };
    for (const c of items) criteria.push({ text: c.text, done: c.done, source });
  }
  for (const section of sections.filter((s) => s.kind === 'criteria')) {
    for (const c of criteriaIn(section.blocks)) criteria.push({ text: c.text, done: c.done, source: descSource });
  }
  for (const section of sections.filter((s) => s.kind !== 'criteria')) {
    for (const b of section.blocks) {
      const m = b.text.match(INLINE_CRITERION);
      if (m && b.kind !== 'heading') criteria.push({ text: m[2].trim(), source: descSource });
    }
  }
  let criteriaInferred = false;
  if (criteria.length === 0) {
    const tasks = blocks.filter((b) => b.kind === 'task' && (b.depth ?? 0) === 0);
    const scenarios = gherkinAnywhere(blocks);
    if (tasks.length > 0) for (const t of tasks) criteria.push({ text: t.text, done: t.done, source: descSource });
    else if (scenarios.length > 0) for (const s of scenarios) criteria.push({ text: s.text, source: descSource });
  }

  const otherBlocks = sections.filter((s) => s.kind === 'other').flatMap((s) => s.blocks);
  const requirements: Extracted[] = requirementSentences(otherBlocks).map((text) => ({ text, source: descSource }));
  if (criteria.length === 0 && requirements.length > 0) {
    criteriaInferred = true;
    criteria.push(...requirements.splice(0, requirements.length));
  }

  const outOfScope: Extracted[] = sections
    .filter((s) => s.kind === 'outOfScope')
    .flatMap((s) => s.blocks)
    .filter((b) => b.kind !== 'heading' && wordCount(b.text) >= 2)
    .map((b) => ({ text: clip(b.text, 300), source: descSource }));

  const decisions: Extracted[] = decisionsIn(blocks, isDecisionIssue(issue)).map((d) => ({
    text: isDecisionIssue(issue) && d.text.length < 40 ? `${issue.summary}: ${d.text}` : d.text,
    rationale: d.rationale,
    source: descSource,
  }));
  if (isDecisionIssue(issue) && decisions.length === 0) decisions.push({ text: issue.summary, source: descSource });

  for (const comment of issue.comments) {
    const commentBlocks = blocksOf(comment.body);
    const source: SourceRef = {
      issueKey: issue.key,
      place: 'comment',
      commentId: comment.id,
      author: comment.author,
      date: comment.created,
    };
    for (const d of decisionsIn(commentBlocks)) decisions.push({ text: d.text, rationale: d.rationale, source });
    for (const b of commentBlocks) {
      const m = b.text.match(CLARIFICATION);
      if (m) requirements.push({ text: clip(m[1].trim(), 300), source });
    }
  }

  return {
    remainder: blocksToText(otherBlocks),
    criteria: dedupe(criteria.map((c) => ({ ...c, text: clip(c.text, 600) }))),
    criteriaInferred,
    decisions: dedupe(decisions),
    requirements: dedupe(requirements),
    outOfScope: dedupe(outOfScope),
  };
}
