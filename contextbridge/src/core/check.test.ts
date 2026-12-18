import { describe, expect, it } from 'vitest';
import { demoIssue, demoReferences, demoRelations, INFORMED_DIFF, INFORMED_PLAN, NAIVE_DIFF } from '../test/fixtures';
import { assembleContext } from './assemble';
import { checkImplementation, MAX_INPUT_CHARS, parseImplementation } from './check';
import { renderCheck } from './render';

const pack = () => assembleContext(demoIssue('story'), demoRelations(), demoReferences);
const statuses = (r: ReturnType<typeof checkImplementation>) => Object.fromEntries(r.criteria.map((c) => [c.id, c.status]));
const decisionStatuses = (r: ReturnType<typeof checkImplementation>) => Object.fromEntries(r.decisions.map((d) => [d.id, d.status]));

describe('parseImplementation', () => {
  it('reads added and removed lines with file and line numbers, and prose around the diff', () => {
    const parsed = parseImplementation(INFORMED_DIFF);
    expect(parsed.isDiff).toBe(true);
    expect(parsed.files).toEqual(['src/auth/lockout.ts', 'src/auth/signin.ts', 'src/auth/lockout.test.ts']);
    expect(parsed.testFiles).toEqual(['src/auth/lockout.test.ts']);
    const constant = parsed.units.find((u) => u.text === 'export const LOCKOUT_MINUTES = 30;')!;
    expect(constant.where).toBe('src/auth/lockout.ts:4');
    expect(parsed.units.filter((u) => u.kind === 'prose')).toHaveLength(3);
  });

  it('reads a plan as prose, and cuts very large input', () => {
    expect(parseImplementation(INFORMED_PLAN).isDiff).toBe(false);
    expect(parseImplementation('x'.repeat(MAX_INPUT_CHARS + 10)).truncated).toBe(true);
  });
});

describe('checkImplementation: the change an agent makes from the story text alone', () => {
  const report = checkImplementation(pack(), NAIVE_DIFF);

  it('reports conflicts', () => {
    expect(report.verdict).toBe('CONFLICTS');
  });

  it('catches the out-of-date 15-minute lockout', () => {
    expect(statuses(report)['AC-1']).toBe('contradicted');
    expect(report.criteria[0].problems[0]).toBe('Your change uses 15 minutes, but D-3 (newer) changed it to 30 minutes.');
    expect(decisionStatuses(report)['D-3']).toBe('contradicted');
  });

  it('catches the remaining-attempts message the security decision forbids', () => {
    expect(decisionStatuses(report)['D-2']).toBe('possibly violated');
    const d2 = report.decisions.find((d) => d.id === 'D-2')!;
    expect(d2.evidence[0].where).toBe('src/auth/signin.ts:12');
    // The problem quotes the decision's own words ("attempts"), not the stems used for matching ("attempt").
    expect(d2.problems[0]).toMatch(/^It forbids "[^"]*attempts[^"]*"/);
    expect(statuses(report)['AC-4']).toBe('superseded');
  });

  it('catches locking by IP address', () => {
    const ip = report.requirementConflicts.find((r) => r.ref === 'R-1')!;
    expect(ip.problem).toBe('It forbids "ip address", and src/auth/lockout.ts:9 looks like it does that.');
  });

  it('finds the missing audit event and the missing tests', () => {
    expect(['missing', 'partial']).toContain(statuses(report)['AC-5']);
    expect(report.nextSteps.some((s) => /no test files/.test(s))).toBe(true);
  });

  it('still credits what it does cover', () => {
    expect(statuses(report)['AC-2']).toBe('covered');
    expect(statuses(report)['AC-3']).toBe('covered');
  });
});

describe('checkImplementation: the change an agent makes with ContextBridge', () => {
  const report = checkImplementation(pack(), INFORMED_DIFF);

  it('covers every current criterion and follows every decision', () => {
    expect(statuses(report)).toEqual({ 'AC-1': 'covered', 'AC-2': 'covered', 'AC-3': 'covered', 'AC-4': 'superseded', 'AC-5': 'covered' });
    expect(decisionStatuses(report)).toEqual({ 'D-1': 'followed', 'D-2': 'followed', 'D-3': 'followed' });
    expect(report.requirementConflicts).toEqual([]);
    expect(report.verdict).toBe('COVERED');
  });

  it('says it follows the newer decision on the lockout length', () => {
    const value = report.linkedConflicts.find((c) => c.conflict.kind === 'value')!;
    expect(value.follows).toBe('b');
    expect(report.criteria[0].problems[0]).toBe('D-3 changed 15 minutes to 30 minutes, and your change uses the new amount.');
  });

  it('sees the tests', () => {
    expect(report.criteria.filter((c) => c.status === 'covered').every((c) => c.tested === true)).toBe(true);
  });

  it('renders a short report an agent can act on', () => {
    const md = renderCheck(report);
    expect(md).toContain('check of your diff: COVERED');
    expect(md).toContain('- AC-1 COVERED, tested');
    expect(md).toContain('## Next steps');
  });
});

describe('checkImplementation: plans and edge cases', () => {
  it('checks a plan that cites criterion ids', () => {
    const report = checkImplementation(pack(), INFORMED_PLAN);
    expect(report.inputKind).toBe('plan');
    expect(statuses(report)).toEqual({ 'AC-1': 'covered', 'AC-2': 'covered', 'AC-3': 'covered', 'AC-4': 'superseded', 'AC-5': 'covered' });
  });

  it('flags out-of-scope work', () => {
    const report = checkImplementation(pack(), `${INFORMED_PLAN}\n7. Add an admin tool to unlock accounts from the support console.`);
    expect(report.scopeCreep).toHaveLength(1);
    expect(report.scopeCreep[0]).toMatch(/Admin tools to unlock accounts/);
  });

  it('reports gaps for an unrelated change', () => {
    const report = checkImplementation(pack(), 'Plan: update the README and bump dependencies.');
    expect(report.verdict).toBe('GAPS');
    expect(Object.values(statuses(report)).filter((s) => s === 'missing').length).toBeGreaterThanOrEqual(3);
  });

  it('does not treat a test or comment that mentions the rule as breaking it', () => {
    const diff = `diff --git a/src/a.test.ts b/src/a.test.ts
--- a/src/a.test.ts
+++ b/src/a.test.ts
@@ -1,1 +1,3 @@
+// Never show how many attempts remain (D-2)
+expect(result.message).not.toContain('attempts remaining');
`;
    const report = checkImplementation(pack(), diff);
    expect(report.decisions.find((d) => d.id === 'D-2')!.status).not.toBe('possibly violated');
  });
});
