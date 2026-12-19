export type SafetyClass = 'A' | 'B' | 'C';
export type Role = 'requirement' | 'test' | 'risk_control';
export type TestResult = 'passed' | 'failed' | 'not_run';
export type Severity = 'critical' | 'major' | 'minor';
export type Verdict = 'READY' | 'AT_RISK' | 'BLOCKED';
export type ApprovalStatus = 'approved' | 'stale' | 'missing';

export type GapCode =
  | 'NO_TEST'
  | 'TEST_FAILED'
  | 'TEST_NOT_RUN'
  | 'NO_RISK_CONTROL'
  | 'NO_APPROVAL'
  | 'STALE_APPROVAL'
  | 'UNCLASSIFIED'
  | 'RISK_CONTROL_UNVERIFIED'
  | 'ORPHAN_TEST';

export interface Approval {
  approvedBy: string;
  approvedAt: string;
  contentHash: string;
  /** Effective class at approval. Absent on approvals written before TraceGuard recorded it. */
  safetyClass?: SafetyClass;
}

/** One Jira issue, normalised into the shape the rule engine needs. */
export interface Artifact {
  key: string;
  summary: string;
  role: Role;
  /** Effective class. Unclassified requirements are treated as C. */
  safetyClass: SafetyClass;
  classified: boolean;
  testResult?: TestResult;
  approval?: Approval;
  /** Hash of the current summary + description, compared against approval.contentHash. */
  contentHash: string;
  fixVersions: string[];
  /** Keys of every issue this one is linked to, any link type, either direction. */
  linkedKeys: string[];
}

export interface Gap {
  code: GapCode;
  severity: Severity;
  issueKey: string;
  message: string;
  relatedKeys: string[];
}

export interface TestRef {
  key: string;
  summary: string;
  result: TestResult;
}

export interface RiskControlRef {
  key: string;
  summary: string;
  verified: boolean;
}

export interface RequirementTrace {
  key: string;
  summary: string;
  safetyClass: SafetyClass;
  classified: boolean;
  tests: TestRef[];
  riskControls: RiskControlRef[];
  approval: ApprovalStatus;
  approvedBy?: string;
  approvedAt?: string;
  gaps: Gap[];
}

export interface IssueRef {
  key: string;
  summary: string;
}

/** Everything TraceGuard knows about one issue, whatever its role. */
export interface IssueTrace {
  key: string;
  summary: string;
  role: Role;
  /** Requirements only. */
  safetyClass?: SafetyClass;
  classified?: boolean;
  approval?: ApprovalStatus;
  approvedAt?: string;
  /** Tests only. */
  testResult?: TestResult;
  requirements: IssueRef[];
  tests: TestRef[];
  riskControls: RiskControlRef[];
  /** Gaps on this issue, most severe first. */
  gaps: Gap[];
  /** Requirements only: gaps on the risk controls linked to it. */
  relatedGaps: Gap[];
}

export interface ReadinessReport {
  version: string | null;
  generatedAt: string;
  verdict: Verdict;
  /** Share of requirements with no critical or major gap, 0-100. */
  traceabilityPct: number;
  counts: {
    requirements: number;
    tests: number;
    riskControls: number;
    critical: number;
    major: number;
    minor: number;
  };
  requirements: RequirementTrace[];
  /** Every gap, most severe first. */
  gaps: Gap[];
}
