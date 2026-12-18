import { toClaim, type Claim } from './assemble';
import {
  clip,
  extractQuantities,
  formatQuantity,
  isNegative,
  isUnitTerm,
  overlap,
  quotedLiterals,
  ratio,
  sameAmount,
  sentences,
  squash,
  termSet,
  type Quantity,
  surfaceWords,
} from './text';
import type { CheckReport, ContextPack, CriterionResult, DecisionResult, Evidence } from './types';

/** Larger inputs are cut: the check is about the change, and Forge functions have a time limit. */
export const MAX_INPUT_CHARS = 200_000;
/** Lines either side of a line that count as "together" when looking for a criterion's terms. */
const WINDOW = 3;

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs|e2e)\/|[._-](test|spec)\.[a-z0-9]+$|_test\.(go|py|rb)$|(^|\/)test_[^/]+\.py$/i;
const DIFF_START = /^(diff --git |--- a\/|\+\+\+ b\/|@@ -\d)/m;
const HTTP_CODE = /\b(?:http|status|code|returns?|respond(?:s|ed)? with|with)\s*:?\s*([1-5]\d\d)\b/gi;
const RESTATES_SCOPE = /out of scope|not in scope|won'?t|will not|not (?:doing|implementing|building)|skip/i;

export interface Unit {
  text: string;
  where: string;
  file?: string;
  kind: 'added' | 'removed' | 'prose';
  test: boolean;
  terms: Set<string>;
  quantities: Quantity[];
  negative: boolean;
  /** Position among units of the same file (or of the plan), for windows. */
  index: number;
  group: string;
  /** An import, include or type declaration: its names count as terms, but it shows no behaviour. */
  isImport: boolean;
}

export interface ParsedImplementation {
  units: Unit[];
  /** Unchanged lines shown around a diff's changes. They still exist after the change, so their exact texts count. */
  kept: string[];
  isDiff: boolean;
  files: string[];
  testFiles: string[];
  truncated: boolean;
}

function unit(text: string, where: string, kind: Unit['kind'], group: string, index: number, file?: string): Unit {
  return {
    text,
    where,
    file,
    kind,
    test: file ? TEST_PATH.test(file) : /\b(test|tests|spec|unit test|integration test)\b/i.test(text),
    terms: termSet(text),
    quantities: extractQuantities(text),
    // "Never show remaining attempts" or expect(msg).not.toContain(...) mention a forbidden thing without doing it.
    negative: isNegative(text),
    index,
    group,
    isImport:
      /^\s*(import\b|from\s+\S+\s+import\b|export\s+\*?\s*\{?[^}]*\}?\s*from\b|#include\b|using\s+[\w.]+;|require\()/.test(text) ||
      /^\s*(export\s+)?(declare\s+)?(type\s+\w+(<[^>]*>)?\s*=|interface\s+\w+|enum\s+\w+)/.test(text),
  };
}

/** Reads a unified diff (git diff) or a free-text plan into units: changed lines, or plan sentences. */
export function parseImplementation(input: string): ParsedImplementation {
  const truncated = input.length > MAX_INPUT_CHARS;
  const text = truncated ? input.slice(0, MAX_INPUT_CHARS) : input;
  const isDiff = DIFF_START.test(text);
  const units: Unit[] = [];
  const kept: string[] = [];
  const files = new Set<string>();
  const counters = new Map<string, number>();
  const next = (group: string) => {
    const n = counters.get(group) ?? 0;
    counters.set(group, n + 1);
    return n;
  };

  let file: string | undefined;
  let newLine = 0;
  let oldLine = 0;
  let inHunk = false;
  let proseLine = 0;
  for (const raw of text.split('\n')) {
    proseLine++;
    if (isDiff) {
      if (raw.startsWith('diff --git ')) {
        file = raw.match(/ b\/(.+)$/)?.[1];
        inHunk = false;
        continue;
      }
      if (raw.startsWith('+++ ')) {
        const p = raw.slice(4).trim();
        if (p !== '/dev/null') file = p.replace(/^b\//, '');
        inHunk = false;
        continue;
      }
      if (raw.startsWith('--- ')) {
        const p = raw.slice(4).trim();
        if (p !== '/dev/null') file = p.replace(/^a\//, '');
        continue;
      }
      const hunk = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
        inHunk = true;
        if (file) files.add(file);
        continue;
      }
      if (/^(index |new file mode|deleted file mode|similarity index|rename (from|to)|old mode|new mode|Binary files)/.test(raw)) continue;
      if (inHunk) {
        const group = file ?? '(unknown file)';
        if (raw.startsWith('+')) {
          const code = raw.slice(1);
          if (code.trim()) units.push(unit(code.trim(), `${group}:${newLine}`, 'added', group, next(group), file));
          newLine++;
          continue;
        }
        if (raw.startsWith('-')) {
          const code = raw.slice(1);
          if (code.trim()) units.push(unit(code.trim(), `${group}:${oldLine} (removed)`, 'removed', `${group} (removed)`, next(`${group} (removed)`), file));
          oldLine++;
          continue;
        }
        if (raw.startsWith(' ') || raw === '') {
          if (raw.trim()) kept.push(raw.slice(1).trim());
          newLine++;
          oldLine++;
          continue;
        }
        if (raw.startsWith('\\')) continue;
        inHunk = false;
      }
    }
    if (!raw.trim()) continue;
    for (const s of sentences(raw)) units.push(unit(s, `plan line ${proseLine}`, 'prose', 'plan', next('plan')));
  }
  const fileList = [...files];
  return { units, kept, isDiff, files: fileList, testFiles: fileList.filter((f) => TEST_PATH.test(f)), truncated };
}

/** Units that count as evidence of what the change does. */
const live = (u: Unit) => u.kind !== 'removed' && !(u.kind === 'prose' && u.negative);
/** Units that could break a rule: not removed, and not saying "not" (a comment or test about the rule is not a violation). */
const acting = (u: Unit) => u.kind !== 'removed' && !u.negative;
const QUOTED = /['"`]/;

function windowTerms(units: Unit[], target: Unit): Set<string> {
  const out = new Set<string>();
  for (const u of units) {
    if (u.group === target.group && Math.abs(u.index - target.index) <= WINDOW && u.kind === target.kind) {
      for (const t of u.terms) out.add(t);
    }
  }
  return out;
}

function evidenceOf(u: Unit): Evidence {
  return { where: u.where, text: clip(u.text, 160), test: u.test };
}

/** A newer decision's amount that replaces an amount in an older statement. */
interface Replacement {
  ref: string;
  amount: Quantity;
}

interface AmountCheck {
  found: Quantity[];
  missing: Quantity[];
  clashes: Array<{ expected: Quantity; actual: Quantity; unit: Unit }>;
}

/** Whether the implementation states the amounts a statement requires, or different ones for the same thing. */
function checkAmounts(required: Quantity[], units: Unit[], explained: Quantity[]): AmountCheck {
  const result: AmountCheck = { found: [], missing: [], clashes: [] };
  const liveUnits = units.filter(live);
  for (const q of required) {
    if (liveUnits.some((u) => u.quantities.some((p) => sameAmount(p, q)))) {
      result.found.push(q);
      continue;
    }
    result.missing.push(q);
    const about = [...q.subject, ...q.modifiers];
    for (const u of liveUnits) {
      const clash = u.quantities.find((p) => {
        if (p.dim !== q.dim || sameAmount(p, q) || explained.some((e) => sameAmount(e, p))) return false;
        const shared = overlap(about, u.terms).shared.length;
        // A very different size (300 ms against 15 minutes) needs more in common to count as the same thing.
        return shared >= (ratio(p, q) <= 10 ? 1 : 2);
      });
      if (clash) {
        result.clashes.push({ expected: q, actual: clash, unit: u });
        break;
      }
    }
  }
  return result;
}

function httpCodes(text: string): string[] {
  return [...text.matchAll(HTTP_CODE)].map((m) => m[1]);
}

/** Checks one acceptance criterion against the implementation. */
function checkCriterion(
  id: string,
  text: string,
  parsed: ParsedImplementation,
  context: {
    allTerms: Set<string>;
    squashed: string;
    numbers: Set<string>;
    prose: string;
    explained: Quantity[];
    replacements: Map<string, Replacement[]>;
  },
): CriterionResult {
  const units = parsed.units;
  const terms = [...termSet(text)].filter((t) => !isUnitTerm(t));
  const matched = terms.filter((t) => context.allTerms.has(t));
  const missing = terms.filter((t) => !context.allTerms.has(t));
  const score = terms.length === 0 ? 1 : matched.length / terms.length;

  // Co-occurrence: the terms should meet near each other, not be scattered over a large change.
  let local = 0;
  let best: Unit[] = [];
  const scored = units
    .filter(live)
    .map((u) => {
      const w = windowTerms(units, u);
      const hits = terms.filter((t) => w.has(t)).length;
      const own = terms.filter((t) => u.terms.has(t)).length;
      return { u, hits, own };
    })
    .filter((s) => s.own > 0);
  for (const s of scored) local = Math.max(local, terms.length === 0 ? 1 : s.hits / terms.length);
  const ownAmounts = extractQuantities(text);
  const literalTexts = quotedLiterals(text).map(squash);
  // A term on every changed line (sign-in, fail) says little; a rare one (reset) points at the right line.
  const liveCount = units.filter(live).length || 1;
  const df = new Map(terms.map((t) => [t, units.filter((u) => live(u) && u.terms.has(t)).length]));
  const weight = (u: Unit) => terms.reduce((sum, t) => sum + (u.terms.has(t) ? Math.log(1 + liveCount / Math.max(1, df.get(t) ?? 1)) : 0), 0);
  // Lines with the criterion's amounts or exact texts are the best evidence; imports show no behaviour.
  const rank = (u: Unit) =>
    (u.quantities.some((p) => ownAmounts.some((q) => q.dim === p.dim)) ? 3 : 0) + (literalTexts.some((l) => squash(u.text).includes(l)) ? 3 : 0);
  best = scored
    .filter((s) => !s.u.isImport)
    .sort((a, b) => rank(b.u) + weight(b.u) - (rank(a.u) + weight(a.u)) || b.hits - a.hits)
    .slice(0, 2)
    .filter((s) => s.own >= Math.min(2, terms.length) || rank(s.u) > 0)
    .map((s) => s.u);

  const problems: string[] = [];
  const own = extractQuantities(text);
  const replaced = context.replacements.get(id) ?? [];
  // A newer decision may have changed an amount in this criterion: the newer amount is the one to meet.
  const required = own.map((q) => replaced.find((r) => r.amount.dim === q.dim && !sameAmount(r.amount, q))?.amount ?? q);
  const amounts = checkAmounts(required, units, context.explained);
  const uses = (q: Quantity) => units.filter(live).some((u) => u.quantities.some((p) => sameAmount(p, q)));
  const stale = new Set<Quantity>();
  own.forEach((q, n) => {
    if (required[n] === q) return;
    const by = replaced.find((r) => r.amount === required[n])!.ref;
    if (uses(required[n])) {
      problems.push(`${by} changed ${formatQuantity(q)} to ${formatQuantity(required[n])}, and your change uses the new amount.`);
    } else if (uses(q)) {
      stale.add(required[n]);
      problems.push(`Your change uses ${formatQuantity(q)}, but ${by} (newer) changed it to ${formatQuantity(required[n])}.`);
      const at = units.filter(live).find((u) => u.quantities.some((p) => sameAmount(p, q)));
      if (at) best = [at, ...best.filter((b) => b !== at)].slice(0, 2);
    }
  });
  const clashes = amounts.clashes.filter((c) => !stale.has(c.expected));
  for (const c of clashes) {
    problems.push(`It says ${formatQuantity(c.expected)}; your change uses ${formatQuantity(c.actual)} at ${c.unit.where}.`);
    best = [c.unit, ...best.filter((b) => b !== c.unit)].slice(0, 2);
  }
  for (const q of amounts.missing) {
    if (!stale.has(q) && !clashes.some((c) => c.expected === q)) problems.push(`${formatQuantity(q)} is not in your change.`);
  }

  const literals = quotedLiterals(text);
  const missingLiterals = literals.filter((l) => !context.squashed.includes(squash(l)));
  for (const l of missingLiterals) problems.push(`The exact text "${l}" is not in your change.`);
  const codes = httpCodes(text);
  const missingCodes = codes.filter((c) => !context.numbers.has(c));
  for (const c of missingCodes) problems.push(`Status code ${c} is not in your change.`);

  const idPattern = new RegExp(`\\b${id.replace('-', '[-\\s]?')}\\b`, 'i');
  const explicit = idPattern.test(context.prose);
  const exactOk = amounts.missing.length === 0 && missingLiterals.length === 0 && missingCodes.length === 0;
  const someEvidence = amounts.found.length > 0 || literals.length > missingLiterals.length;

  let status: CriterionResult['status'];
  if (clashes.length > 0 || stale.size > 0) status = 'contradicted';
  else if (exactOk && score >= 0.5 && (local >= 0.34 || terms.length <= 2) && (best.length > 0 || terms.length === 0)) status = 'covered';
  else if (exactOk && explicit && score >= 0.34) status = 'covered';
  else if (score >= 0.25 || explicit || someEvidence) status = 'partial';
  else status = 'missing';

  if (status !== 'covered' && status !== 'contradicted') {
    const removed = units.filter((u) => u.kind === 'removed' && terms.filter((t) => u.terms.has(t)).length >= Math.max(2, Math.ceil(terms.length * 0.6)));
    if (removed.length > 0) problems.push(`Lines your change removes mention it (${removed[0].where}); check that required behaviour was not removed.`);
  }

  let tested: boolean | null = null;
  const testUnits = units.filter((u) => u.test && live(u));
  if (parsed.testFiles.length > 0 || testUnits.length > 0) {
    tested = testUnits.some((u) => {
      const own = terms.filter((t) => windowTerms(units, u).has(t)).length;
      return own >= Math.min(2, terms.length) || u.quantities.some((p) => extractQuantities(text).some((q) => sameAmount(p, q)));
    });
  }

  return {
    id,
    text,
    status,
    score: Math.round(score * 100) / 100,
    matched,
    missing,
    evidence: best.map(evidenceOf),
    tested,
    problems,
  };
}

/** Terms a statement asks for, without the ones it forbids. */
export function positiveTerms(claim: Claim): string[] {
  const forbidden = new Set(claim.prohibitions.flat());
  return [...claim.terms].filter((t) => !forbidden.has(t));
}

/**
 * The first unit that seems to do what a prohibition forbids. Only distinctive terms count: in
 * "never reveal how many attempts remain", "attempts" is everyday vocabulary of the work item, so a line about
 * attempts is no violation, but a user-facing string about remaining attempts is.
 */
export function findViolation(forbidden: string[], units: Unit[], vocabulary: Set<string>): Unit | undefined {
  const distinctive = forbidden.filter((t) => !vocabulary.has(t));
  let best: { unit: Unit; strength: number } | undefined;
  for (const u of units.filter(acting)) {
    const has = (t: string) => u.terms.has(t) || (t === 'show' && u.kind === 'added' && QUOTED.test(u.text));
    let strength = 0;
    if (distinctive.length === 0) {
      if (forbidden.length >= 2 && forbidden.every(has)) strength = forbidden.length;
    } else {
      const matched = distinctive.filter(has);
      const real = matched.filter((t) => t !== 'show' || u.terms.has('show'));
      if (real.length >= 1 && matched.length >= Math.ceil(distinctive.length * 0.5) && (matched.length >= 2 || distinctive.length <= 2)) {
        strength = matched.length;
      }
    }
    // The line that matches most of the prohibition is the best evidence.
    if (strength > 0 && (!best || strength > best.strength)) best = { unit: u, strength };
  }
  return best?.unit;
}

/** Checks a decision: contradicted amounts, possible violations of what it forbids, or evidence it was followed. */
function checkDecision(
  claim: Claim,
  units: Unit[],
  context: { allTerms: Set<string>; squashed: string; explained: Quantity[]; vocabulary: Set<string> },
): DecisionResult {
  const problems: string[] = [];
  const evidence: Evidence[] = [];
  const amounts = checkAmounts(claim.quantities, units, context.explained);
  for (const c of amounts.clashes) {
    problems.push(`It says ${formatQuantity(c.expected)}; your change uses ${formatQuantity(c.actual)} at ${c.unit.where}.`);
    evidence.push(evidenceOf(c.unit));
  }
  let violated = false;
  for (const forbidden of claim.prohibitions) {
    const hit = findViolation(forbidden, units, context.vocabulary);
    if (hit) {
      violated = true;
      problems.push(`It forbids "${surfaceWords(claim.text, forbidden).join(' ')}", and ${hit.where} looks like it does that.`);
      evidence.push(evidenceOf(hit));
    }
  }
  const literals = quotedLiterals(claim.text);
  const foundLiterals = literals.filter((l) => context.squashed.includes(squash(l)));
  for (const l of literals.filter((x) => !foundLiterals.includes(x))) problems.push(`The exact text "${l}" is not in your change.`);
  const positive = positiveTerms(claim).filter((t) => !isUnitTerm(t));
  const matched = positive.filter((t) => context.allTerms.has(t)).length;
  const touches = [...claim.terms].some((t) => context.allTerms.has(t));
  const exact = claim.quantities.length + literals.length;
  let status: DecisionResult['status'];
  if (amounts.clashes.length > 0) status = 'contradicted';
  else if (violated) status = 'possibly violated';
  // Exact amounts and texts are the strongest evidence a decision was followed.
  else if (exact > 0) status = amounts.missing.length === 0 && foundLiterals.length === literals.length ? 'followed' : 'not evident';
  else if (positive.length === 0) status = touches ? 'followed' : 'not evident';
  else status = matched / positive.length >= 0.5 ? 'followed' : 'not evident';
  if (status === 'followed' && evidence.length === 0) {
    const best = units.filter(live).find((u) => claim.quantities.some((q) => u.quantities.some((p) => sameAmount(p, q))));
    if (best) evidence.push(evidenceOf(best));
  }
  return { id: claim.ref, text: claim.text, status, problems, evidence: evidence.slice(0, 2) };
}

/**
 * Checks an implementation plan or diff against a work item's context: which acceptance criteria it covers,
 * misses or contradicts, whether it follows the recorded decisions, and which side of each open conflict it takes.
 */
export function checkImplementation(pack: ContextPack, implementation: string): CheckReport {
  const parsed = parseImplementation(implementation);
  const liveUnits = parsed.units.filter(live);
  const allTerms = new Set(liveUnits.flatMap((u) => [...u.terms]));
  const squashed = squash([...liveUnits.map((u) => u.text), ...parsed.kept].join('\n'));
  const numbers = new Set(liveUnits.flatMap((u) => u.text.match(/\b\d{3}\b/g) ?? []));
  const prose = parsed.units
    .filter((u) => u.kind === 'prose' || u.kind === 'added')
    .map((u) => u.text)
    .join('\n');

  const activeDecisions = pack.decisions.filter((d) => d.status === 'active');
  const claims: Claim[] = [
    ...pack.criteria.map((c) => toClaim(c.id, 'criterion', c.text, c.source)),
    ...activeDecisions.map((d) => toClaim(d.id, 'decision', d.text, d.source)),
    ...pack.requirements.map((r) => toClaim(r.id, 'requirement', r.text, r.source)),
  ];
  // Amounts a newer decision replaced: older statement id -> the newer amounts. The older amounts no longer count.
  const replacements = new Map<string, Replacement[]>();
  const outdated: Array<{ ref: string; amount: Quantity }> = [];
  for (const c of pack.conflicts) {
    if (c.kind !== 'value' || !c.resolution || !c.newer) continue;
    const older = c.newer === 'a' ? c.b : c.a;
    const newer = c.newer === 'a' ? c.a : c.b;
    const newerAmount = extractQuantities(newer.text).find((q) => formatQuantity(q) === newer.amount);
    const olderAmount = extractQuantities(older.text).find((q) => formatQuantity(q) === older.amount);
    if (newerAmount) replacements.set(older.ref, [...(replacements.get(older.ref) ?? []), { ref: newer.ref, amount: newerAmount }]);
    if (olderAmount) outdated.push({ ref: older.ref, amount: olderAmount });
  }
  // An amount that some other current statement asks for is not a contradiction of this one.
  const explainedFor = (ref: string) =>
    claims
      .filter((c) => c.ref !== ref)
      .flatMap((c) => c.quantities.filter((q) => !outdated.some((o) => o.ref === c.ref && sameAmount(o.amount, q))));

  const criteria = pack.criteria.map((c): CriterionResult => {
    if (c.supersededBy) {
      return {
        id: c.id,
        text: c.text,
        status: 'superseded',
        score: 0,
        matched: [],
        missing: [],
        evidence: [],
        tested: null,
        problems: [`${c.supersededBy} replaced it, so it is not required. The decision checks below cover the newer rule.`],
      };
    }
    return checkCriterion(c.id, c.text, parsed, { allTerms, squashed, numbers, prose, explained: explainedFor(c.id), replacements });
  });
  // Everyday vocabulary of the work item: what its current criteria and decisions ask for.
  const vocabulary = new Set(
    claims.filter((c) => !pack.criteria.some((x) => x.id === c.ref && x.supersededBy)).flatMap((c) => positiveTerms(c)),
  );
  const decisions = activeDecisions.map((d) =>
    checkDecision(claims.find((c) => c.ref === d.id)!, parsed.units, { allTerms, squashed, explained: explainedFor(d.id), vocabulary }),
  );

  const requirementConflicts: CheckReport['requirementConflicts'] = [];
  for (const r of pack.requirements) {
    const claim = claims.find((c) => c.ref === r.id)!;
    const amounts = checkAmounts(claim.quantities, parsed.units, explainedFor(r.id));
    const add = (problem: string) => requirementConflicts.push({ ref: r.id, issueKey: r.source.issueKey, text: r.text, problem });
    for (const c of amounts.clashes) add(`It says ${formatQuantity(c.expected)}; your change uses ${formatQuantity(c.actual)} at ${c.unit.where}.`);
    for (const forbidden of claim.prohibitions) {
      const hit = findViolation(forbidden, parsed.units, vocabulary);
      if (hit) add(`It forbids "${surfaceWords(claim.text, forbidden).join(' ')}", and ${hit.where} looks like it does that.`);
    }
  }

  const linkedConflicts = pack.conflicts.map((conflict) => {
    if (conflict.kind !== 'value') return { conflict };
    const amountOf = (s: typeof conflict.a) => extractQuantities(s.text).find((q) => formatQuantity(q) === s.amount);
    const qa = amountOf(conflict.a);
    const qb = amountOf(conflict.b);
    const uses = (q?: Quantity) => !!q && liveUnits.some((u) => u.quantities.some((p) => sameAmount(p, q)));
    const ua = uses(qa);
    const ub = uses(qb);
    const follows: 'a' | 'b' | 'neither' | undefined = ua && !ub ? 'a' : ub && !ua ? 'b' : !ua && !ub ? 'neither' : undefined;
    return { conflict, follows };
  });

  const scopeCreep: string[] = [];
  for (const item of pack.outOfScope) {
    const terms = [...termSet(item.text)].filter((t) => !isUnitTerm(t));
    if (terms.length < 2) continue;
    const hit = liveUnits.find((u) => {
      if (u.kind === 'prose' && RESTATES_SCOPE.test(u.text)) return false;
      const shared = terms.filter((t) => u.terms.has(t)).length;
      return shared >= Math.max(2, Math.ceil(terms.length * 0.7));
    });
    if (hit) scopeCreep.push(`"${clip(item.text, 120)}" is out of scope, but ${hit.where} looks like it: ${clip(hit.text, 120)}`);
  }

  const contradicted = criteria.filter((c) => c.status === 'contradicted');
  const notCovered = criteria.filter((c) => c.status === 'missing' || c.status === 'partial');
  const badDecisions = decisions.filter((d) => d.status === 'contradicted' || d.status === 'possibly violated');
  const verdict: CheckReport['verdict'] =
    contradicted.length > 0 || badDecisions.length > 0 || requirementConflicts.length > 0
      ? 'CONFLICTS'
      : notCovered.length > 0 || criteria.length === 0
        ? 'GAPS'
        : 'COVERED';

  const nextSteps: string[] = [];
  for (const c of contradicted) nextSteps.push(`Fix ${c.id}: ${c.problems[0] ?? 'your change contradicts it.'}`);
  for (const d of badDecisions) nextSteps.push(`Check ${d.id}: ${d.problems[0]}`);
  for (const r of requirementConflicts) nextSteps.push(`Check ${r.ref} (${r.issueKey}): ${r.problem}`);
  for (const c of notCovered) {
    const why = c.problems[0] ?? (c.missing.length > 0 ? `nothing in your change mentions ${surfaceWords(c.text, c.missing.slice(0, 5)).join(', ')}.` : 'the evidence is thin.');
    nextSteps.push(`${c.status === 'missing' ? 'Cover' : 'Finish'} ${c.id}: ${why}`);
  }
  const untested = criteria.filter((c) => c.tested === false && c.status !== 'missing').map((c) => c.id);
  if (untested.length > 0) nextSteps.push(`Add tests for ${untested.join(', ')}: no changed test mentions them.`);
  if (parsed.isDiff && parsed.testFiles.length === 0 && criteria.length > 0) nextSteps.push('Your change has no test files. Add tests that show each criterion is met.');
  for (const lc of linkedConflicts) {
    if (lc.conflict.resolution) continue;
    nextSteps.push(`Confirm ${lc.conflict.id} with the owner of ${lc.conflict.a.issueKey}: ${lc.conflict.a.ref} and ${lc.conflict.b.ref} disagree.`);
  }
  for (const s of scopeCreep) nextSteps.push(`Remove or confirm: ${s}`);

  const notes = [
    'This check compares the terms, amounts and exact texts in your change with each statement. It cannot prove behaviour, so run the tests as well.',
  ];
  if (parsed.truncated) notes.push(`Only the first ${MAX_INPUT_CHARS.toLocaleString('en-US')} characters of your input were checked.`);
  if (!parsed.isDiff) notes.push('The input was read as a plan. Send `git diff` output to check the code itself.');
  if (!/\bAC[-\s]?\d/i.test(prose) && criteria.length > 0) {
    notes.push('Tip: mention criterion ids such as AC-1 in your plan or commit message for a more precise check.');
  }

  return {
    issueKey: pack.issue.key,
    summary: pack.issue.summary,
    inputKind: parsed.isDiff ? 'diff' : 'plan',
    verdict,
    criteria,
    decisions,
    requirementConflicts,
    linkedConflicts,
    scopeCreep,
    files: parsed.files,
    testFiles: parsed.testFiles,
    nextSteps,
    notes,
  };
}
