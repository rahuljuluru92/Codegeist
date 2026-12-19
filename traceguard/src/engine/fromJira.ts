import { createHash } from 'node:crypto';
import type { Approval, Artifact, Role, SafetyClass, TestResult } from './types';

export const LABELS = {
  requirement: 'tg-requirement',
  test: 'tg-test',
  riskControl: 'tg-risk-control',
  testFailed: 'tg-test-failed',
  demo: 'tg-demo',
  classA: 'tg-class-a',
  classB: 'tg-class-b',
  classC: 'tg-class-c',
} as const;

export const APPROVAL_PROPERTY = 'traceguard-approval';

export const ARTIFACT_JQL_LABELS = [LABELS.requirement, LABELS.test, LABELS.riskControl];

/** The subset of a Jira Cloud REST v3 issue that TraceGuard reads. */
export interface JiraIssue {
  /** Jira always sends it; demo and test data may leave it out. */
  id?: string;
  key: string;
  fields: {
    summary?: string;
    description?: unknown;
    labels?: string[];
    status?: { statusCategory?: { key?: string } };
    issuelinks?: Array<{ inwardIssue?: { key: string }; outwardIssue?: { key: string } }>;
    fixVersions?: Array<{ id?: string; name: string }>;
  };
  properties?: Record<string, unknown>;
}

/** Flattens Atlassian Document Format (or a plain string) to text. */
export function adfToText(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (typeof node === 'object') {
    const n = node as { type?: string; text?: string; content?: unknown[] };
    if (n.type === 'text') return n.text ?? '';
    if (n.type === 'hardBreak') return '\n';
    const inner = adfToText(n.content ?? []);
    const isBlock = n.type === 'paragraph' || n.type === 'heading' || n.type === 'listItem' || n.type === 'codeBlock';
    return isBlock ? `${inner}\n` : inner;
  }
  return '';
}

/** Plain text as Atlassian Document Format, one paragraph per non-empty line. */
export function toAdf(text: string): object {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  return {
    type: 'doc',
    version: 1,
    content: lines.map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
  };
}

/** Fingerprint of what a reviewer approved: summary + description text, whitespace-normalised. */
export function contentHash(summary: string, descriptionText: string): string {
  const normalised = `${summary.trim()}\n${descriptionText.replace(/\s+/g, ' ').trim()}`;
  return createHash('sha256').update(normalised).digest('hex');
}

export function roleFromLabels(labels: string[]): Role | null {
  if (labels.includes(LABELS.requirement)) return 'requirement';
  if (labels.includes(LABELS.riskControl)) return 'risk_control';
  if (labels.includes(LABELS.test)) return 'test';
  return null;
}

export function classFromLabels(labels: string[]): { safetyClass: SafetyClass; classified: boolean } {
  if (labels.includes(LABELS.classC)) return { safetyClass: 'C', classified: true };
  if (labels.includes(LABELS.classB)) return { safetyClass: 'B', classified: true };
  if (labels.includes(LABELS.classA)) return { safetyClass: 'A', classified: true };
  return { safetyClass: 'C', classified: false };
}

export function testResultOf(labels: string[], statusCategoryKey: string | undefined): TestResult {
  if (labels.includes(LABELS.testFailed)) return 'failed';
  if (statusCategoryKey === 'done') return 'passed';
  return 'not_run';
}

/** How a person classified an issue in TraceGuard. A null role means TraceGuard ignores the issue. */
export interface Classification {
  role: Role | null;
  /** Requirements only; null leaves it unclassified. */
  safetyClass?: SafetyClass | null;
  /** Tests only. */
  testFailed?: boolean;
}

const ROLE_LABEL: Record<Role, string> = {
  requirement: LABELS.requirement,
  test: LABELS.test,
  risk_control: LABELS.riskControl,
};
const CLASS_LABEL: Record<SafetyClass, string> = { A: LABELS.classA, B: LABELS.classB, C: LABELS.classC };

/** The TraceGuard labels an issue with this classification carries. */
export function classificationLabels({ role, safetyClass, testFailed }: Classification): string[] {
  if (!role) return [];
  const labels = [ROLE_LABEL[role]];
  if (role === 'requirement' && safetyClass) labels.push(CLASS_LABEL[safetyClass]);
  if (role === 'test' && testFailed) labels.push(LABELS.testFailed);
  return labels;
}

/** The label changes that give an issue this classification. Labels TraceGuard does not manage are never touched. */
export function labelEdits(current: string[], target: Classification): Array<{ add: string } | { remove: string }> {
  const managed = [...Object.values(ROLE_LABEL), ...Object.values(CLASS_LABEL), LABELS.testFailed];
  const wanted = classificationLabels(target);
  return [
    ...wanted.filter((l) => !current.includes(l)).map((add) => ({ add })),
    ...managed.filter((l) => current.includes(l) && !wanted.includes(l)).map((remove) => ({ remove })),
  ];
}

function parseApproval(value: unknown): Approval | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Partial<Approval>;
  if (typeof v.approvedBy !== 'string' || typeof v.approvedAt !== 'string' || typeof v.contentHash !== 'string') {
    return undefined;
  }
  return {
    approvedBy: v.approvedBy,
    approvedAt: v.approvedAt,
    contentHash: v.contentHash,
    ...(v.safetyClass === 'A' || v.safetyClass === 'B' || v.safetyClass === 'C' ? { safetyClass: v.safetyClass } : {}),
  };
}

export function toArtifact(issue: JiraIssue): Artifact | null {
  const labels = issue.fields.labels ?? [];
  const role = roleFromLabels(labels);
  if (!role) return null;
  const summary = issue.fields.summary ?? '';
  const { safetyClass, classified } = classFromLabels(labels);
  const linkedKeys = (issue.fields.issuelinks ?? [])
    .map((l) => l.inwardIssue?.key ?? l.outwardIssue?.key)
    .filter((k): k is string => typeof k === 'string');

  return {
    key: issue.key,
    summary,
    role,
    safetyClass,
    classified,
    testResult: role === 'test' ? testResultOf(labels, issue.fields.status?.statusCategory?.key) : undefined,
    approval: role === 'requirement' ? parseApproval(issue.properties?.[APPROVAL_PROPERTY]) : undefined,
    contentHash: contentHash(summary, adfToText(issue.fields.description)),
    fixVersions: (issue.fields.fixVersions ?? []).map((v) => v.name),
    linkedKeys: [...new Set(linkedKeys)],
  };
}

/**
 * Jira reports a link on both issues, but an issue fetched alone only shows its own side.
 * Make links symmetric so a test linked from a requirement also "sees" the requirement.
 */
export function symmetriseLinks(artifacts: Artifact[]): Artifact[] {
  const extra = new Map<string, Set<string>>();
  for (const a of artifacts) {
    for (const k of a.linkedKeys) {
      if (!extra.has(k)) extra.set(k, new Set());
      extra.get(k)!.add(a.key);
    }
  }
  return artifacts.map((a) => ({
    ...a,
    linkedKeys: [...new Set([...a.linkedKeys, ...(extra.get(a.key) ?? [])])],
  }));
}
