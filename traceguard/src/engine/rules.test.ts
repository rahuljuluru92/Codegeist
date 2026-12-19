import { describe, expect, it } from 'vitest';
import { DEMO_ITEMS, DEMO_VERSION, demoApprovalHash, demoLinks } from '../demo/dataset';
import { APPROVAL_PROPERTY, LABELS, contentHash, symmetriseLinks, toAdf, toArtifact, type JiraIssue } from './fromJira';
import { compareKeys, evaluate } from './rules';
import type { Artifact } from './types';

const NOW = new Date('2026-12-14T10:00:00Z');

function art(partial: Partial<Artifact> & Pick<Artifact, 'key' | 'role'>): Artifact {
  return {
    summary: partial.key,
    safetyClass: 'A',
    classified: true,
    contentHash: 'h',
    fixVersions: [],
    linkedKeys: [],
    ...partial,
  };
}
const approved = { approvedBy: 'u1', approvedAt: '2026-12-01T00:00:00Z', contentHash: 'h' };

describe('requirement rules', () => {
  it('reports a fully traced class C requirement as READY', () => {
    const report = evaluate(
      [
        art({ key: 'X-1', role: 'requirement', safetyClass: 'C', approval: approved, linkedKeys: ['X-2', 'X-3'] }),
        art({ key: 'X-2', role: 'test', testResult: 'passed', linkedKeys: ['X-1', 'X-3'] }),
        art({ key: 'X-3', role: 'risk_control', linkedKeys: ['X-1', 'X-2'] }),
      ],
      { now: NOW },
    );
    expect(report.verdict).toBe('READY');
    expect(report.traceabilityPct).toBe(100);
    expect(report.gaps).toEqual([]);
  });

  it('flags a missing test as critical for class B/C and major for class A', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', safetyClass: 'C', approval: approved, linkedKeys: ['X-9'] }),
      art({ key: 'X-2', role: 'requirement', safetyClass: 'A', approval: approved }),
      art({ key: 'X-9', role: 'risk_control', linkedKeys: ['X-1'] }),
    ]);
    const noTest = report.gaps.filter((g) => g.code === 'NO_TEST');
    expect(noTest.map((g) => [g.issueKey, g.severity])).toEqual([
      ['X-1', 'critical'],
      ['X-2', 'major'],
    ]);
  });

  it('prefers TEST_FAILED over TEST_NOT_RUN', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', approval: approved, linkedKeys: ['X-2', 'X-3'] }),
      art({ key: 'X-2', role: 'test', testResult: 'failed', linkedKeys: ['X-1'] }),
      art({ key: 'X-3', role: 'test', testResult: 'not_run', linkedKeys: ['X-1'] }),
    ]);
    expect(report.gaps.map((g) => g.code)).toEqual(['TEST_FAILED']);
    expect(report.gaps[0].relatedKeys).toEqual(['X-2']);
  });

  it('reports tests that have not run', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', approval: approved, linkedKeys: ['X-2'] }),
      art({ key: 'X-2', role: 'test', testResult: 'not_run', linkedKeys: ['X-1'] }),
    ]);
    expect(report.gaps.map((g) => [g.code, g.severity])).toEqual([['TEST_NOT_RUN', 'major']]);
    expect(report.verdict).toBe('AT_RISK');
  });

  it('requires risk controls only for class B and C', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', safetyClass: 'A', approval: approved, linkedKeys: ['X-4'] }),
      art({ key: 'X-2', role: 'requirement', safetyClass: 'B', approval: approved, linkedKeys: ['X-4'] }),
      art({ key: 'X-3', role: 'requirement', safetyClass: 'C', approval: approved, linkedKeys: ['X-4'] }),
      art({ key: 'X-4', role: 'test', testResult: 'passed', linkedKeys: ['X-1', 'X-2', 'X-3'] }),
    ]);
    expect(report.gaps.map((g) => [g.issueKey, g.code, g.severity])).toEqual([
      ['X-3', 'NO_RISK_CONTROL', 'critical'],
      ['X-2', 'NO_RISK_CONTROL', 'major'],
    ]);
  });

  it('detects missing and stale approvals', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', safetyClass: 'C', linkedKeys: ['X-3'] }),
      art({ key: 'X-2', role: 'requirement', approval: { ...approved, contentHash: 'old' }, linkedKeys: ['X-3'] }),
      art({ key: 'X-3', role: 'test', testResult: 'passed', linkedKeys: ['X-1', 'X-2'] }),
    ]);
    const codes = report.gaps.map((g) => [g.issueKey, g.code, g.severity]);
    expect(codes).toContainEqual(['X-1', 'NO_APPROVAL', 'critical']);
    expect(codes).toContainEqual(['X-2', 'STALE_APPROVAL', 'major']);
    expect(report.requirements.find((r) => r.key === 'X-2')?.approval).toBe('stale');
  });

  it('treats unclassified requirements as class C and flags them', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', safetyClass: 'C', classified: false, approval: approved, linkedKeys: ['X-2'] }),
      art({ key: 'X-2', role: 'test', testResult: 'passed', linkedKeys: ['X-1'] }),
    ]);
    expect(report.gaps.map((g) => [g.code, g.severity])).toEqual([
      ['NO_RISK_CONTROL', 'critical'],
      ['UNCLASSIFIED', 'minor'],
    ]);
  });
});

describe('stale approvals', () => {
  const staleMessage = (approval: Artifact['approval'], contentHash = 'h') =>
    evaluate([
      art({ key: 'X-1', role: 'requirement', safetyClass: 'A', contentHash, approval, linkedKeys: ['X-2'] }),
      art({ key: 'X-2', role: 'test', testResult: 'passed', linkedKeys: ['X-1'] }),
    ]).gaps.map((g) => g.message);

  it('says what changed and when it was approved, in UTC', () => {
    expect(staleMessage(approved, 'edited')).toEqual([
      'X-1 was changed after it was approved on 2026-12-01 00:00 UTC. It needs re-approval.',
    ]);
    expect(staleMessage({ ...approved, safetyClass: 'C' })).toEqual([
      'X-1 was reclassified from C to A after it was approved on 2026-12-01 00:00 UTC. It needs re-approval.',
    ]);
    expect(staleMessage({ ...approved, safetyClass: 'A' })).toEqual([]);
  });
});

describe('risk control and test rules', () => {
  it('flags risk controls without a passing test and orphan tests', () => {
    const report = evaluate([
      art({ key: 'X-1', role: 'requirement', approval: approved, linkedKeys: ['X-2', 'X-5'] }),
      art({ key: 'X-2', role: 'test', testResult: 'passed', linkedKeys: ['X-1'] }),
      art({ key: 'X-5', role: 'risk_control', linkedKeys: ['X-1', 'X-6'] }),
      art({ key: 'X-6', role: 'test', testResult: 'failed', linkedKeys: ['X-5'] }),
      art({ key: 'X-7', role: 'test', testResult: 'passed' }),
    ]);
    expect(report.gaps.map((g) => [g.issueKey, g.code])).toEqual([
      ['X-5', 'RISK_CONTROL_UNVERIFIED'],
      ['X-7', 'ORPHAN_TEST'],
    ]);
    expect(report.gaps[0].message).toContain('X-6 failed');
  });

  it('scopes requirements to a fix version and pulls in their linked evidence', () => {
    const report = evaluate(
      [
        art({ key: 'X-1', role: 'requirement', approval: approved, fixVersions: ['1.0'], linkedKeys: ['X-3'] }),
        art({ key: 'X-2', role: 'requirement', fixVersions: ['2.0'] }),
        art({ key: 'X-3', role: 'test', testResult: 'passed', linkedKeys: ['X-1'] }),
      ],
      { version: '1.0' },
    );
    expect(report.requirements.map((r) => r.key)).toEqual(['X-1']);
    expect(report.counts.tests).toBe(1);
    expect(report.verdict).toBe('READY');
  });

  it('does not call an empty scope READY', () => {
    const report = evaluate([], { version: 'nope' });
    expect(report.verdict).toBe('AT_RISK');
    expect(report.traceabilityPct).toBe(0);
  });
});

describe('Jira normalisation', () => {
  it('maps labels, status, links and approval properties', () => {
    const a = toArtifact({
      key: 'CGM-1',
      fields: {
        summary: 'Req',
        description: toAdf('Some text'),
        labels: [LABELS.requirement, LABELS.classB],
        issuelinks: [{ outwardIssue: { key: 'CGM-2' } }, { inwardIssue: { key: 'CGM-3' } }],
        fixVersions: [{ name: '1.0' }],
      },
      properties: { [APPROVAL_PROPERTY]: approved },
    })!;
    expect(a.role).toBe('requirement');
    expect(a.safetyClass).toBe('B');
    expect(a.linkedKeys).toEqual(['CGM-2', 'CGM-3']);
    expect(a.approval).toEqual(approved);
    expect(a.contentHash).toBe(contentHash('Req', 'Some text'));
  });

  it('ignores issues without a TraceGuard label and malformed approvals', () => {
    expect(toArtifact({ key: 'CGM-9', fields: { labels: ['other'] } })).toBeNull();
    const a = toArtifact({ key: 'CGM-1', fields: { labels: [LABELS.requirement] }, properties: { [APPROVAL_PROPERTY]: { approvedBy: 1 } } });
    expect(a?.approval).toBeUndefined();
  });

  it('derives test results', () => {
    const t = (labels: string[], cat?: string) =>
      toArtifact({ key: 'T-1', fields: { labels: [LABELS.test, ...labels], status: { statusCategory: { key: cat } } } })!.testResult;
    expect(t([], 'done')).toBe('passed');
    expect(t([LABELS.testFailed], 'done')).toBe('failed');
    expect(t([], 'indeterminate')).toBe('not_run');
  });

  it('sorts issue keys numerically', () => {
    expect(['CGM-10', 'CGM-2', 'CGM-1'].sort(compareKeys)).toEqual(['CGM-1', 'CGM-2', 'CGM-10']);
  });
});

describe('demo dataset', () => {
  /** Simulates what the demo loader creates in Jira, then reads it back the way the app does. */
  function demoArtifacts(): Artifact[] {
    const keyOf = new Map(DEMO_ITEMS.map((item, i) => [item.id, `CGM-${i + 1}`]));
    const linksBySource = new Map<string, string[]>();
    for (const [from, to] of demoLinks()) {
      linksBySource.set(from, [...(linksBySource.get(from) ?? []), keyOf.get(to)!]);
    }
    const issues: JiraIssue[] = DEMO_ITEMS.map((item) => {
      const roleLabel = { requirement: LABELS.requirement, test: LABELS.test, risk_control: LABELS.riskControl }[item.role];
      const labels: string[] = [roleLabel, LABELS.demo];
      if (item.safetyClass) labels.push(`tg-class-${item.safetyClass.toLowerCase()}`);
      if (item.testResult === 'failed') labels.push(LABELS.testFailed);
      return {
        key: keyOf.get(item.id)!,
        fields: {
          summary: item.summary,
          description: toAdf(item.description),
          labels,
          status: { statusCategory: { key: item.testResult === 'not_run' || !item.testResult ? 'new' : 'done' } },
          issuelinks: (linksBySource.get(item.id) ?? []).map((key) => ({ outwardIssue: { key } })),
          fixVersions: [{ name: DEMO_VERSION }],
        },
        properties: item.approval
          ? { [APPROVAL_PROPERTY]: { approvedBy: 'demo', approvedAt: '2026-12-01T00:00:00Z', contentHash: demoApprovalHash(item) } }
          : {},
      };
    });
    return symmetriseLinks(issues.map(toArtifact).filter((a): a is Artifact => a !== null));
  }

  it('produces the intended story: blocked release, 50% traceability, one gap of every kind', () => {
    const report = evaluate(demoArtifacts(), { version: DEMO_VERSION, now: NOW });
    expect(report.verdict).toBe('BLOCKED');
    expect(report.traceabilityPct).toBe(50);
    expect(report.counts).toEqual({ requirements: 12, tests: 13, riskControls: 5, critical: 3, major: 5, minor: 2 });
    expect(new Set(report.gaps.map((g) => g.code))).toEqual(
      new Set([
        'TEST_FAILED',
        'NO_TEST',
        'NO_RISK_CONTROL',
        'TEST_NOT_RUN',
        'STALE_APPROVAL',
        'NO_APPROVAL',
        'RISK_CONTROL_UNVERIFIED',
        'UNCLASSIFIED',
        'ORPHAN_TEST',
      ]),
    );
  });
});
