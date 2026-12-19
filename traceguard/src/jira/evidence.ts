import { route } from '@forge/api';
import {
  APPROVAL_PROPERTY,
  LABELS,
  adfToText,
  classFromLabels,
  contentHash,
  labelEdits,
  toAdf,
  type Classification,
  type JiraIssue,
} from '../engine/fromJira';
import type { Approval, IssueTrace } from '../engine/types';
import {
  JiraError,
  assertIssueKey,
  getProject,
  getTraceLinkType,
  jira,
  linkIssues,
  pickIssueType,
  projectKeyOf,
  readIssueTrace,
  type Requester,
} from './client';

/*
 * Every change TraceGuard makes to a team's real issues. All of them run as the current user,
 * so Jira's own permissions decide what is allowed.
 */

export interface RecordedApproval extends Approval {
  /** Lets the page ask Jira's search for this issue up to date, since the search index lags behind the write. */
  issueId?: string;
}

/** Records the current user's approval of a requirement, fingerprinting what they approved. */
export async function approveRequirement(req: Requester, issueKey: string, accountId: string): Promise<RecordedApproval> {
  const key = assertIssueKey(issueKey);
  const issue = await jira<JiraIssue>(req, route`/rest/api/3/issue/${key}?fields=summary,description,labels`);
  const labels = issue.fields.labels ?? [];
  if (!labels.includes(LABELS.requirement)) throw new Error(`${key} is not marked as a TraceGuard requirement.`);
  const approval: Approval = {
    approvedBy: accountId,
    approvedAt: new Date().toISOString(),
    contentHash: contentHash(issue.fields.summary ?? '', adfToText(issue.fields.description)),
    safetyClass: classFromLabels(labels).safetyClass,
  };
  await jira(req, route`/rest/api/3/issue/${key}/properties/${APPROVAL_PROPERTY}`, { method: 'PUT', body: approval });
  return { ...approval, issueId: issue.id };
}

/** Reads a classification sent by the page, rejecting anything that is not one of the offered choices. */
export function parseClassification(value: unknown): Classification {
  const v = (value ?? {}) as Record<string, unknown>;
  const { role, safetyClass, testFailed } = v;
  if (role !== null && role !== 'requirement' && role !== 'test' && role !== 'risk_control') {
    throw new Error('Choose a TraceGuard role for this issue.');
  }
  if (safetyClass !== undefined && safetyClass !== null && safetyClass !== 'A' && safetyClass !== 'B' && safetyClass !== 'C') {
    throw new Error('Choose safety class A, B or C.');
  }
  return { role, safetyClass, testFailed: testFailed === true };
}

/** Sets an issue's TraceGuard role, safety class and failed mark by editing its labels. */
export async function classifyIssue(req: Requester, issueKey: string, target: Classification): Promise<void> {
  const key = assertIssueKey(issueKey);
  const issue = await jira<JiraIssue>(req, route`/rest/api/3/issue/${key}?fields=labels`);
  const labels = labelEdits(issue.fields.labels ?? [], target);
  if (labels.length === 0) return;
  await jira(req, route`/rest/api/3/issue/${key}`, { method: 'PUT', body: { update: { labels } } });
}

const MAX_SUMMARY = 255;
const MAX_STEPS = 10_000;
/** Teams that have a dedicated test issue type expect tests to use it. */
const TEST_ISSUE_TYPES = ['Test', 'Test Case', 'Task', 'Story'];

export interface NewTest {
  /** The requirement or risk control the test verifies. */
  issueKey: string;
  summary: string;
  /** Steps and expected results, one per line. */
  steps?: string;
}

export interface CreatedTest {
  key: string;
  /** True when the same test was already linked, so nothing was created. */
  alreadyExisted: boolean;
  warnings: string[];
  /** The requirement or risk control after the change. */
  trace: IssueTrace;
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Creates a verification test and links it to the requirement or risk control it verifies. */
export async function createVerificationTest(req: Requester, input: NewTest): Promise<CreatedTest> {
  const summary = oneLine(input.summary ?? '').slice(0, MAX_SUMMARY);
  if (!summary) throw new Error('The new test needs a summary.');

  const { issue, trace } = await readIssueTrace(req, input.issueKey);
  if (!trace || trace.role === 'test') {
    throw new Error(
      `${issue.key} is not marked as a requirement or risk control in TraceGuard, so there is nothing for a test to verify.`,
    );
  }

  // An agent may repeat a call; the same test must not be created twice.
  const existing = trace.tests.find((t) => oneLine(t.summary).toLowerCase() === summary.toLowerCase());
  if (existing) return { key: existing.key, alreadyExisted: true, warnings: [], trace };

  const [project, linkType] = await Promise.all([getProject(req, projectKeyOf(issue.key)), getTraceLinkType(req)]);
  const warnings: string[] = [];
  const steps = (input.steps ?? '').trim().slice(0, MAX_STEPS);
  const fixVersions = (issue.fields.fixVersions ?? []).flatMap((v) => (v.id ? [{ id: v.id }] : []));
  const create = (extra: object) =>
    jira<{ key: string }>(req, route`/rest/api/3/issue`, {
      method: 'POST',
      body: {
        fields: {
          project: { id: project.id },
          issuetype: { id: pickIssueType(project, TEST_ISSUE_TYPES) },
          summary,
          labels: [LABELS.test],
          ...(steps ? { description: toAdf(steps) } : {}),
          ...extra,
        },
      },
    });

  let created: { key: string };
  try {
    created = await create(fixVersions.length > 0 ? { fixVersions } : {});
  } catch (e) {
    // Some projects do not let people set a release on new issues. The link alone still puts the test in scope.
    if (!(e instanceof JiraError) || !('fixVersions' in e.fieldErrors)) throw e;
    warnings.push(`The test was not assigned to the release of ${issue.key}, because this project does not allow it on new issues.`);
    created = await create({});
  }

  try {
    await linkIssues(req, linkType, issue.key, created.key);
  } catch (e) {
    throw new Error(
      `Created test ${created.key}, but could not link it to ${issue.key}. Link the two issues in Jira to finish. ${(e as Error).message}`,
    );
  }

  const after = await readIssueTrace(req, issue.key);
  return { key: created.key, alreadyExisted: false, warnings, trace: after.trace ?? trace };
}
