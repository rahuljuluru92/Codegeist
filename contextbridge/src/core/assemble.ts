import { richTextToPlain } from './adf';
import { extractIssue, type Extracted } from './extract';
import { clip, clipLines, extractQuantities, formatQuantity, isNegative, overlap, prohibitedTerms, ratio, sameAmount, termSet, type Quantity } from './text';
import type {
  Conflict,
  ConflictSide,
  ContextPack,
  Criterion,
  Decision,
  LinkedItem,
  RawIssue,
  RawReference,
  RawRelation,
  Requirement,
  SourceRef,
} from './types';

const MAX_DESCRIPTION = 4000;
const MAX_REQUIREMENTS = 40;
const MAX_CONFLICTS = 12;

/** Words in a decision that say it replaces an earlier statement. */
const SUPERSEDES = /\b(supersed(?:e|es|ed|ing)|replac(?:e|es|ed|ing)|overrid(?:e|es|ing)|overrode|instead of|no longer|chang(?:e|ed|ing) (?:from|to)|revis(?:e|ed|ing)|not \d+(?:\.\d+)?)\b/i;

/** A statement that can conflict with another: a criterion, a decision or a requirement. */
export interface Claim {
  ref: string;
  issueKey: string;
  text: string;
  date?: string;
  kind: 'criterion' | 'decision' | 'requirement';
  quantities: Quantity[];
  terms: Set<string>;
  negative: boolean;
  prohibitions: string[][];
}

export function toClaim(ref: string, kind: Claim['kind'], text: string, source: SourceRef): Claim {
  return {
    ref,
    issueKey: source.issueKey,
    text,
    date: source.date,
    kind,
    quantities: extractQuantities(text),
    terms: termSet(text),
    negative: isNegative(text),
    prohibitions: prohibitedTerms(text),
  };
}

function side(c: Claim, amount?: Quantity): ConflictSide {
  return { ref: c.ref, issueKey: c.issueKey, text: c.text, date: c.date, amount: amount ? formatQuantity(amount) : undefined };
}

function newerOf(a: Claim, b: Claim): 'a' | 'b' | undefined {
  if (!a.date || !b.date || a.date === b.date) return undefined;
  return a.date > b.date ? 'a' : 'b';
}

/** Two statements give different amounts for the same thing: "locked for 15 minutes" and "lockout lasts 30 minutes". */
function valueConflict(a: Claim, b: Claim): { qa: Quantity; qb: Quantity; about: string[] } | null {
  for (const qa of a.quantities) {
    for (const qb of b.quantities) {
      if (qa.dim !== qb.dim || sameAmount(qa, qb)) continue;
      // Both statements must also name the same amount elsewhere, or be about the same subject.
      if (a.quantities.some((x) => sameAmount(x, qb)) || b.quantities.some((x) => sameAmount(x, qa))) continue;
      const { shared, jaccard, coverage } = overlap(qa.subject, qb.subject);
      if (shared.length === 0) continue;
      // Amounts of very different size (300 ms and 15 minutes) are usually about different things: demand more overlap.
      const close = ratio(qa, qb) <= 10;
      if (jaccard >= 0.5 || (close && (jaccard >= 0.2 || coverage >= 0.5))) return { qa, qb, about: shared };
    }
  }
  return null;
}

/** One statement forbids what the other requires: "show how many attempts remain" and "never reveal how many attempts remain". */
function polarityConflict(a: Claim, b: Claim): string[] | null {
  const pairs: Array<[Claim, Claim]> = [
    [a, b],
    [b, a],
  ];
  for (const [neg, pos] of pairs) {
    if (!neg.negative || pos.negative) continue;
    for (const forbidden of neg.prohibitions) {
      const shared = forbidden.filter((t) => pos.terms.has(t));
      if (shared.length >= 2 && shared.length >= Math.ceil(forbidden.length * 0.7)) return shared;
    }
  }
  return null;
}

/** Finds statements that contradict each other across the work item, its parent, linked items and comments. */
export function findConflicts(claims: Claim[]): Conflict[] {
  const conflicts: Conflict[] = [];
  for (let i = 0; i < claims.length && conflicts.length < MAX_CONFLICTS; i++) {
    for (let j = i + 1; j < claims.length && conflicts.length < MAX_CONFLICTS; j++) {
      const a = claims[i];
      const b = claims[j];
      // Two criteria of one item are the item's own definition; ids differ but they rarely contradict on purpose.
      if (a.kind === 'criterion' && b.kind === 'criterion') continue;
      const value = valueConflict(a, b);
      const polarity = value ? null : polarityConflict(a, b);
      if (!value && !polarity) continue;
      const newer = newerOf(a, b);
      const conflict: Conflict = {
        id: '',
        kind: value ? 'value' : 'polarity',
        a: side(a, value?.qa),
        b: side(b, value?.qb),
        about: value ? value.about : polarity!,
        newer,
      };
      const newerClaim = newer === 'a' ? a : newer === 'b' ? b : undefined;
      const olderClaim = newer === 'a' ? b : newer === 'b' ? a : undefined;
      if (newerClaim && olderClaim && newerClaim.kind === 'decision' && SUPERSEDES.test(newerClaim.text)) {
        conflict.resolution = `${newerClaim.ref} is newer and says it replaces the earlier statement, so ${olderClaim.ref} looks out of date.`;
      }
      conflicts.push(conflict);
    }
  }
  return conflicts.map((c, i) => ({ ...c, id: `C-${i + 1}` }));
}

function toLinked(rel: RawRelation): LinkedItem {
  const issue = rel.issue;
  return {
    key: rel.key,
    summary: issue?.summary ?? rel.summary ?? '',
    type: issue?.type ?? rel.type ?? '',
    status: issue?.status ?? rel.status ?? '',
    statusCategory: issue?.statusCategory ?? rel.statusCategory ?? '',
    relationship: rel.relationship,
    readable: issue !== null,
    excerpt: issue ? clip(richTextToPlain(issue.description), 200) || undefined : undefined,
  };
}

const byDate = <T extends { source: SourceRef }>(items: T[]): T[] =>
  items
    .map((item, i) => ({ item, i }))
    .sort((x, y) => (x.item.source.date ?? '').localeCompare(y.item.source.date ?? '') || x.i - y.i)
    .map((x) => x.item);

/**
 * Builds the context pack for a work item from what was read from Jira. Pure: the same input always
 * gives the same output, which is what the unit tests rely on.
 */
export function assembleContext(
  focus: RawIssue,
  relations: RawRelation[],
  references: RawReference[] = [],
  notes: string[] = [],
): ContextPack {
  const own = extractIssue(focus);
  const readable = relations.filter((r) => r.issue !== null);

  const criteria: Criterion[] = own.criteria.map((c, i) => ({ id: `AC-${i + 1}`, text: c.text, source: c.source, done: c.done }));

  const requirementItems: Extracted[] = [...own.requirements];
  const decisionItems: Extracted[] = [...own.decisions];
  const outOfScope = [...own.outOfScope];
  for (const rel of readable) {
    const ex = extractIssue(rel.issue!);
    requirementItems.push(...ex.criteria, ...ex.requirements);
    decisionItems.push(...ex.decisions);
    if (rel.relationship === 'parent') outOfScope.push(...ex.outOfScope);
  }

  const requirements: Requirement[] = requirementItems
    .slice(0, MAX_REQUIREMENTS)
    .map((r, i) => ({ id: `R-${i + 1}`, text: r.text, source: r.source }));

  // Oldest first, so new decisions get new ids and the ids an agent already used keep pointing at the same text.
  const decisions: Decision[] = byDate(decisionItems).map((d, i) => ({
    id: `D-${i + 1}`,
    text: d.text,
    rationale: d.rationale,
    source: d.source,
    status: 'active',
  }));

  const claims: Claim[] = [
    ...criteria.map((c) => toClaim(c.id, 'criterion', c.text, c.source)),
    ...decisions.map((d) => toClaim(d.id, 'decision', d.text, d.source)),
    ...requirements.map((r) => toClaim(r.id, 'requirement', r.text, r.source)),
  ];
  const conflicts = findConflicts(claims);
  for (const c of conflicts) {
    if (!c.resolution || !c.newer) continue;
    const older = c.newer === 'a' ? c.b : c.a;
    const newer = c.newer === 'a' ? c.a : c.b;
    const decision = decisions.find((d) => d.id === older.ref);
    if (decision) {
      decision.status = 'superseded';
      decision.supersededBy = newer.ref;
    }
    const criterion = criteria.find((x) => x.id === older.ref);
    if (criterion && c.kind === 'polarity') criterion.supersededBy = newer.ref;
    if (criterion && c.kind === 'value' && newer.amount) criterion.amendedBy = { ref: newer.ref, amount: newer.amount };
  }

  const linked = relations.map(toLinked);
  const openBlockers = linked.filter((l) => /blocked by|depends on/i.test(l.relationship) && l.statusCategory !== 'done');

  const allNotes = [...notes];
  const unreadable = relations.length - readable.length;
  if (unreadable > 0) {
    allNotes.push(`${unreadable} linked item${unreadable === 1 ? ' is' : 's are'} not readable with your Jira permissions, so their content is missing.`);
  }
  if (criteria.length === 0) {
    allNotes.push(`${focus.key} has no acceptance criteria. Ask its owner for them, or treat its summary and description as the only requirements.`);
  } else if (own.criteriaInferred) {
    allNotes.push(
      `${focus.key} has no "Acceptance criteria" section, so the criteria were inferred from requirement-like sentences in its description.`,
    );
  }

  return {
    issue: {
      key: focus.key,
      summary: focus.summary,
      type: focus.type,
      status: focus.status,
      statusCategory: focus.statusCategory,
      priority: focus.priority,
      labels: focus.labels,
      components: focus.components,
      fixVersions: focus.fixVersions,
      updated: focus.updated,
      url: focus.url,
      description: clipLines(own.remainder, MAX_DESCRIPTION),
    },
    criteria,
    decisions,
    requirements,
    outOfScope: outOfScope.map((o) => ({ text: o.text, source: o.source })),
    linked,
    conflicts,
    openBlockers,
    references,
    notes: allNotes,
  };
}
