import type {
  ApprovalStatus,
  Artifact,
  Gap,
  IssueTrace,
  ReadinessReport,
  RequirementTrace,
  RiskControlRef,
  SafetyClass,
  Severity,
  TestRef,
  Verdict,
} from './types';

const SEVERITY_RANK: Record<Severity, number> = { critical: 0, major: 1, minor: 2 };

/** Sorts "CGM-2" before "CGM-10". */
export function compareKeys(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true });
}

/** "2026-12-14T10:00:00.000Z" -> "2026-12-14 10:00 UTC". Reviewers sit in different time zones, so say which one. */
function utcMinute(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function sortGaps(gaps: Gap[]): Gap[] {
  return [...gaps].sort(
    (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || compareKeys(a.issueKey, b.issueKey),
  );
}

function bySeverityForClass(safetyClass: SafetyClass, ifC: Severity, ifB: Severity, ifA: Severity): Severity {
  return safetyClass === 'C' ? ifC : safetyClass === 'B' ? ifB : ifA;
}

function linkedOfRole(artifact: Artifact, byKey: Map<string, Artifact>, role: Artifact['role']): Artifact[] {
  return artifact.linkedKeys
    .map((k) => byKey.get(k))
    .filter((a): a is Artifact => a !== undefined && a.role === role)
    .sort((a, b) => compareKeys(a.key, b.key));
}

/** A risk control counts as verified when at least one linked test passed and none failed. */
export function isRiskControlVerified(rc: Artifact, byKey: Map<string, Artifact>): boolean {
  const tests = linkedOfRole(rc, byKey, 'test');
  return tests.some((t) => t.testResult === 'passed') && !tests.some((t) => t.testResult === 'failed');
}

/** An approval is stale once the text or the safety class differs from what the reviewer approved. */
export function approvalStatus(req: Artifact): ApprovalStatus {
  const { approval } = req;
  if (!approval) return 'missing';
  const reclassified = approval.safetyClass !== undefined && approval.safetyClass !== req.safetyClass;
  return approval.contentHash === req.contentHash && !reclassified ? 'approved' : 'stale';
}

function requirementGaps(req: Artifact, tests: Artifact[], riskControls: Artifact[]): Gap[] {
  const gaps: Gap[] = [];
  const cls = req.safetyClass;
  const gap = (code: Gap['code'], severity: Severity, message: string, relatedKeys: string[] = []) =>
    gaps.push({ code, severity, issueKey: req.key, message, relatedKeys });

  if (tests.length === 0) {
    gap('NO_TEST', bySeverityForClass(cls, 'critical', 'critical', 'major'), `${req.key} has no linked verification test.`);
  } else {
    const failed = tests.filter((t) => t.testResult === 'failed');
    const passed = tests.filter((t) => t.testResult === 'passed');
    if (failed.length > 0) {
      gap(
        'TEST_FAILED',
        'critical',
        `${req.key} has a failed verification test: ${failed.map((t) => t.key).join(', ')}.`,
        failed.map((t) => t.key),
      );
    } else if (passed.length === 0) {
      gap(
        'TEST_NOT_RUN',
        'major',
        `${req.key} has linked tests but none has passed yet: ${tests.map((t) => t.key).join(', ')}.`,
        tests.map((t) => t.key),
      );
    }
  }

  if ((cls === 'B' || cls === 'C') && riskControls.length === 0) {
    gap(
      'NO_RISK_CONTROL',
      cls === 'C' ? 'critical' : 'major',
      `${req.key} is class ${cls} but has no linked risk control measure.`,
    );
  }

  const approval = approvalStatus(req);
  if (approval === 'missing') {
    gap('NO_APPROVAL', cls === 'C' ? 'critical' : 'major', `${req.key} has not been approved by a reviewer.`);
  } else if (approval === 'stale') {
    const { approvedAt, safetyClass } = req.approval!;
    const change = safetyClass && safetyClass !== cls ? `reclassified from ${safetyClass} to ${cls}` : 'changed';
    gap('STALE_APPROVAL', 'major', `${req.key} was ${change} after it was approved on ${utcMinute(approvedAt)}. It needs re-approval.`);
  }

  if (!req.classified) {
    gap('UNCLASSIFIED', 'minor', `${req.key} has no safety class, so it is treated as class C.`);
  }

  return gaps;
}

export interface EvaluateOptions {
  /** Fix version name to scope the report to; null or undefined means the whole project. */
  version?: string | null;
  now?: Date;
}

export function evaluate(artifacts: Artifact[], options: EvaluateOptions = {}): ReadinessReport {
  const version = options.version ?? null;
  const byKey = new Map(artifacts.map((a) => [a.key, a]));
  const inVersion = (a: Artifact) => version === null || a.fixVersions.includes(version);

  const requirements = artifacts.filter((a) => a.role === 'requirement' && inVersion(a)).sort((a, b) => compareKeys(a.key, b.key));

  const scopedRiskControls = new Map<string, Artifact>();
  const scopedTests = new Map<string, Artifact>();
  const traces: RequirementTrace[] = [];

  for (const req of requirements) {
    const tests = linkedOfRole(req, byKey, 'test');
    const riskControls = linkedOfRole(req, byKey, 'risk_control');
    tests.forEach((t) => scopedTests.set(t.key, t));
    riskControls.forEach((rc) => scopedRiskControls.set(rc.key, rc));

    const approval = approvalStatus(req);
    traces.push({
      key: req.key,
      summary: req.summary,
      safetyClass: req.safetyClass,
      classified: req.classified,
      tests: tests.map<TestRef>((t) => ({ key: t.key, summary: t.summary, result: t.testResult ?? 'not_run' })),
      riskControls: riskControls.map<RiskControlRef>((rc) => ({
        key: rc.key,
        summary: rc.summary,
        verified: isRiskControlVerified(rc, byKey),
      })),
      approval,
      approvedBy: req.approval?.approvedBy,
      approvedAt: req.approval?.approvedAt,
      gaps: sortGaps(requirementGaps(req, tests, riskControls)),
    });
  }

  for (const a of artifacts) {
    if (a.role === 'risk_control' && inVersion(a)) scopedRiskControls.set(a.key, a);
  }
  for (const rc of scopedRiskControls.values()) {
    linkedOfRole(rc, byKey, 'test').forEach((t) => scopedTests.set(t.key, t));
  }
  for (const a of artifacts) {
    if (a.role === 'test' && inVersion(a)) scopedTests.set(a.key, a);
  }

  const otherGaps: Gap[] = [];
  for (const rc of scopedRiskControls.values()) {
    if (isRiskControlVerified(rc, byKey)) continue;
    const tests = linkedOfRole(rc, byKey, 'test');
    const failed = tests.filter((t) => t.testResult === 'failed');
    otherGaps.push({
      code: 'RISK_CONTROL_UNVERIFIED',
      severity: 'major',
      issueKey: rc.key,
      message:
        tests.length === 0
          ? `Risk control ${rc.key} has no linked test proving it is effective.`
          : failed.length > 0
            ? `Risk control ${rc.key} is not verified: test ${failed.map((t) => t.key).join(', ')} failed.`
            : `Risk control ${rc.key} is not verified: none of its tests has passed yet.`,
      relatedKeys: tests.map((t) => t.key),
    });
  }
  for (const t of scopedTests.values()) {
    const tracesTo = t.linkedKeys.some((k) => {
      const role = byKey.get(k)?.role;
      return role === 'requirement' || role === 'risk_control';
    });
    if (!tracesTo) {
      otherGaps.push({
        code: 'ORPHAN_TEST',
        severity: 'minor',
        issueKey: t.key,
        message: `Test ${t.key} is not linked to any requirement or risk control.`,
        relatedKeys: [],
      });
    }
  }

  const gaps = sortGaps([...traces.flatMap((t) => t.gaps), ...otherGaps]);
  const count = (s: Severity) => gaps.filter((g) => g.severity === s).length;
  const critical = count('critical');
  const major = count('major');
  const traced = traces.filter((t) => !t.gaps.some((g) => g.severity !== 'minor')).length;
  const verdict: Verdict = critical > 0 ? 'BLOCKED' : major > 0 ? 'AT_RISK' : 'READY';

  return {
    version,
    generatedAt: (options.now ?? new Date()).toISOString(),
    verdict: traces.length === 0 ? 'AT_RISK' : verdict,
    traceabilityPct: traces.length === 0 ? 0 : Math.round((traced / traces.length) * 100),
    counts: {
      requirements: traces.length,
      tests: scopedTests.size,
      riskControls: scopedRiskControls.size,
      critical,
      major,
      minor: count('minor'),
    },
    requirements: traces,
    gaps,
  };
}

/**
 * The trace of a single issue. `artifacts` must hold the issue, everything it links to, and the tests of its
 * linked risk controls; with those, the gaps are the same ones the release report shows for this issue.
 */
export function traceIssue(key: string, artifacts: Artifact[]): IssueTrace | null {
  const byKey = new Map(artifacts.map((a) => [a.key, a]));
  const issue = byKey.get(key);
  if (!issue) return null;

  const { gaps } = evaluate(artifacts);
  const riskControls = linkedOfRole(issue, byKey, 'risk_control');
  const isRequirement = issue.role === 'requirement';
  return {
    key,
    summary: issue.summary,
    role: issue.role,
    ...(isRequirement
      ? {
          safetyClass: issue.safetyClass,
          classified: issue.classified,
          approval: approvalStatus(issue),
          approvedAt: issue.approval?.approvedAt,
        }
      : {}),
    testResult: issue.testResult,
    requirements: linkedOfRole(issue, byKey, 'requirement').map((r) => ({ key: r.key, summary: r.summary })),
    tests: linkedOfRole(issue, byKey, 'test').map((t) => ({ key: t.key, summary: t.summary, result: t.testResult ?? 'not_run' })),
    riskControls: riskControls.map((rc) => ({ key: rc.key, summary: rc.summary, verified: isRiskControlVerified(rc, byKey) })),
    gaps: gaps.filter((g) => g.issueKey === key),
    relatedGaps: isRequirement ? gaps.filter((g) => riskControls.some((rc) => rc.key === g.issueKey)) : [],
  };
}
