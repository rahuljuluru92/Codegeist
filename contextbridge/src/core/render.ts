import { clip, surfaceWords } from './text';
import type { CheckReport, Conflict, ContextPack, CriterionResult, DecisionResult, SourceRef } from './types';

/*
 * Markdown for coding agents. Short lines, stable ids (AC-1, D-2, R-3, C-1) and a source for every statement,
 * so the agent can cite them and a reviewer can check them in Jira.
 */

const day = (iso?: string) => (iso ? iso.slice(0, 10) : '');

/** A Markdown code span that keeps backticks in the code (template literals, shell substitutions) as they are. */
export function codeSpan(code: string): string {
  const longestRun = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  if (longestRun === 0) return `\`${code}\``;
  const fence = '`'.repeat(longestRun + 1);
  return `${fence} ${code} ${fence}`;
}

function where(source: SourceRef): string {
  if (source.place === 'comment') {
    return `comment${source.author ? ` by ${source.author}` : ''} on ${source.issueKey}${source.date ? `, ${day(source.date)}` : ''}`;
  }
  const place = source.place === 'description' ? '' : ` "${source.place}" field`;
  return `${source.issueKey}${place}`;
}

function conflictLine(c: Conflict): string {
  const a = `${c.a.ref} (${c.a.issueKey}${c.a.date ? `, ${day(c.a.date)}` : ''})`;
  const b = `${c.b.ref} (${c.b.issueKey}${c.b.date ? `, ${day(c.b.date)}` : ''})`;
  const head =
    c.kind === 'value'
      ? `${a} says ${c.a.amount}; ${b} says ${c.b.amount}. Both are about: ${c.about.join(', ')}.`
      : `${a} and ${b} disagree: one forbids what the other asks for (${c.about.join(', ')}).`;
  const quotes = `\n  - ${c.a.ref}: "${clip(c.a.text, 160)}"\n  - ${c.b.ref}: "${clip(c.b.text, 160)}"`;
  const tail = c.resolution
    ? ` ${c.resolution}`
    : c.newer
      ? ` ${c.newer === 'a' ? c.a.ref : c.b.ref} is newer. Confirm with the owner which one holds.`
      : ' Confirm with the owner which one holds.';
  return `- ${c.id} [${c.kind}] ${head}${tail}${quotes}`;
}

export function renderContext(pack: ContextPack): string {
  const i = pack.issue;
  const out: string[] = [];
  out.push(`# ${i.key}: ${i.summary}`);
  const meta = [i.type, i.status, i.priority ? `priority ${i.priority}` : '', i.updated ? `updated ${day(i.updated)}` : '']
    .filter(Boolean)
    .join(' · ');
  out.push(meta);
  const tags = [
    i.labels.length ? `Labels: ${i.labels.join(', ')}` : '',
    i.components.length ? `Components: ${i.components.join(', ')}` : '',
    i.fixVersions.length ? `Release: ${i.fixVersions.join(', ')}` : '',
  ].filter(Boolean);
  if (tags.length) out.push(tags.join(' · '));
  if (i.url) out.push(i.url);

  out.push('', `## Acceptance criteria (${pack.criteria.length})`);
  if (pack.criteria.length === 0) out.push('None written. See Notes.');
  for (const c of pack.criteria) {
    const from = c.source.place === 'description' ? '' : ` [from the "${c.source.place}" field]`;
    const replaced = c.supersededBy
      ? ` [SUPERSEDED by ${c.supersededBy}: do not build this]`
      : c.amendedBy
        ? ` [AMOUNT CHANGED by ${c.amendedBy.ref} to ${c.amendedBy.amount}]`
        : '';
    out.push(`- ${c.id}${replaced}: ${c.text}${c.done ? ' [checked in Jira]' : ''}${from}`);
  }

  const active = pack.decisions.filter((d) => d.status === 'active');
  out.push('', `## Decisions (${active.length} active${pack.decisions.length > active.length ? `, ${pack.decisions.length - active.length} superseded` : ''}; newest first)`);
  if (pack.decisions.length === 0) out.push('None recorded on this item, its parent or its linked items.');
  for (const d of [...pack.decisions].reverse()) {
    const status = d.status === 'superseded' ? ` [SUPERSEDED by ${d.supersededBy}]` : '';
    out.push(`- ${d.id}${status} (${where(d.source)}): ${d.text}${d.rationale ? ` Reason: ${d.rationale}` : ''}`);
  }

  out.push('', `## Conflicts to resolve (${pack.conflicts.length})`);
  if (pack.conflicts.length === 0) out.push('None found between the criteria, decisions and linked items.');
  for (const c of pack.conflicts) out.push(conflictLine(c));

  if (pack.requirements.length > 0) {
    out.push('', `## Other requirements (${pack.requirements.length}) from the description, comments, parent and linked items`);
    for (const r of pack.requirements) out.push(`- ${r.id} (${where(r.source)}): ${r.text}`);
  }

  if (pack.outOfScope.length > 0) {
    out.push('', '## Out of scope: do not build these');
    for (const o of pack.outOfScope) out.push(`- ${o.text} (${o.source.issueKey})`);
  }

  out.push('', `## Linked work items (${pack.linked.length})`);
  if (pack.linked.length === 0) out.push('None.');
  for (const l of pack.linked) {
    const blocker = pack.openBlockers.some((b) => b.key === l.key) ? ' OPEN BLOCKER' : '';
    const body = l.readable ? `${l.type} "${l.summary}" (${l.status})` : '(not readable with your permissions)';
    out.push(`- ${l.key} [${l.relationship}] ${body}${blocker}`);
  }

  if (pack.references.length > 0) {
    out.push('', '## References (links only; ContextBridge does not read them)');
    for (const r of pack.references.slice(0, 10)) out.push(`- ${r.kind}: ${r.title} ${r.url}`);
  }

  if (i.description) out.push('', '## Rest of the description', i.description);

  if (pack.notes.length > 0) {
    out.push('', '## Notes');
    for (const n of pack.notes) out.push(`- ${n}`);
  }

  out.push(
    '',
    '## How to use this',
    '- Treat the acceptance criteria and active decisions as the definition of done. Superseded decisions are history only.',
    '- If a conflict above affects your change, ask the user which side holds before you code it, or follow the newer statement and say so.',
    '- Mention criterion ids (AC-1, AC-2) in your plan. Before you finish, call check-implementation with your plan or `git diff`.',
  );
  return out.join('\n');
}

const STATUS_WORD: Record<CriterionResult['status'], string> = {
  covered: 'COVERED',
  partial: 'PARTIAL',
  missing: 'MISSING',
  contradicted: 'CONTRADICTED',
  superseded: 'SUPERSEDED',
};

function criterionLines(c: CriterionResult): string[] {
  const tested = c.tested === true ? ', tested' : c.tested === false && c.status !== 'missing' ? ', no test found' : '';
  const lines = [`- ${c.id} ${STATUS_WORD[c.status]}${tested}: ${clip(c.text, 200)}`];
  for (const p of c.problems) lines.push(`  - ${c.status === 'covered' || c.status === 'superseded' ? 'note' : 'problem'}: ${p}`);
  if (c.status !== 'covered' && c.missing.length > 0) lines.push(`  - not mentioned: ${surfaceWords(c.text, c.missing.slice(0, 8)).join(', ')}`);
  for (const e of c.evidence) lines.push(`  - evidence: ${e.where} ${codeSpan(e.text)}`);
  return lines;
}

function decisionLines(d: DecisionResult): string[] {
  const lines = [`- ${d.id} ${d.status.toUpperCase()}: ${clip(d.text, 200)}`];
  for (const p of d.problems) lines.push(`  - problem: ${p}`);
  for (const e of d.evidence) lines.push(`  - evidence: ${e.where} ${codeSpan(e.text)}`);
  return lines;
}

export function renderCheck(report: CheckReport): string {
  const count = (s: CriterionResult['status']) => report.criteria.filter((c) => c.status === s).length;
  const dcount = (s: DecisionResult['status']) => report.decisions.filter((d) => d.status === s).length;
  const out: string[] = [];
  out.push(`# ${report.issueKey} check of your ${report.inputKind}: ${report.verdict}`);
  out.push(report.summary);
  out.push(
    `Criteria: ${count('covered')} covered, ${count('partial')} partial, ${count('missing')} missing, ${count('contradicted')} contradicted` +
      `${count('superseded') ? `, ${count('superseded')} superseded` : ''} (of ${report.criteria.length}).` +
      ` Decisions: ${dcount('followed')} followed, ${dcount('not evident')} not evident, ${dcount('possibly violated')} possibly violated, ${dcount('contradicted')} contradicted.`,
  );
  if (report.inputKind === 'diff') {
    out.push(`Files: ${report.files.length} changed, ${report.testFiles.length} of them tests.`);
  }

  out.push('', '## Acceptance criteria');
  if (report.criteria.length === 0) out.push('The work item has no acceptance criteria to check against.');
  const order: CriterionResult['status'][] = ['contradicted', 'missing', 'partial', 'covered', 'superseded'];
  for (const s of order) for (const c of report.criteria.filter((x) => x.status === s)) out.push(...criterionLines(c));

  if (report.decisions.length > 0) {
    out.push('', '## Decisions');
    const dorder: DecisionResult['status'][] = ['contradicted', 'possibly violated', 'not evident', 'followed'];
    for (const s of dorder) for (const d of report.decisions.filter((x) => x.status === s)) out.push(...decisionLines(d));
  }

  if (report.requirementConflicts.length > 0) {
    out.push('', '## Other requirements your change disagrees with');
    for (const r of report.requirementConflicts) out.push(`- ${r.ref} (${r.issueKey}): ${r.problem}\n  - "${clip(r.text, 160)}"`);
  }

  if (report.linkedConflicts.length > 0) {
    out.push('', '## Conflicts between linked items');
    for (const { conflict: c, follows } of report.linkedConflicts) {
      const side = follows === 'a' ? `Your change follows ${c.a.ref} (${c.a.amount}).` : follows === 'b' ? `Your change follows ${c.b.ref} (${c.b.amount}).` : follows === 'neither' ? 'Your change uses neither amount.' : '';
      const what = c.kind === 'value' ? `${c.a.ref} says ${c.a.amount}; ${c.b.ref} says ${c.b.amount}.` : `${c.a.ref} and ${c.b.ref} disagree about ${c.about.join(', ')}.`;
      out.push(`- ${c.id}: ${[what, side, c.resolution ?? ''].filter(Boolean).join(' ')}`);
    }
  }

  if (report.scopeCreep.length > 0) {
    out.push('', '## Possibly out of scope');
    for (const s of report.scopeCreep) out.push(`- ${s}`);
  }

  out.push('', '## Next steps');
  if (report.nextSteps.length === 0) out.push('None. Every criterion is covered and no decision is contradicted.');
  report.nextSteps.forEach((s, n) => out.push(`${n + 1}. ${s}`));

  out.push('', '## Notes');
  for (const n of report.notes) out.push(`- ${n}`);
  return out.join('\n');
}
