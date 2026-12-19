import { route } from '@forge/api';
import { APPROVAL_PROPERTY, LABELS, classificationLabels, toAdf } from '../engine/fromJira';
import {
  assertProjectKey,
  getProject,
  getTraceLinkType,
  jira,
  linkIssues,
  mapLimit,
  pickIssueType,
  searchIssues,
  type ProjectInfo,
  type Requester,
} from '../jira/client';
import { DEMO_ITEMS, DEMO_VERSION, demoApprovalHash, type DemoItem } from './dataset';
import { planDemoFinish } from './plan';

/*
 * Loading the demo takes two resolver calls so neither comes near Forge's 25-second limit:
 *   1. createDemoIssues: the release and the 30 issues (one bulk request).
 *   2. finishDemoData: links, test results and approvals. It reads what is already done and only
 *      does the rest, stopping new work after FINISH_BUDGET_MS. The page calls it until remaining is 0.
 */

/** Time after which finishDemoData starts no new Jira requests; in-flight ones still complete. */
export const FINISH_BUDGET_MS = 12_000;

export interface CreateDemoResult {
  alreadyLoaded: boolean;
  created: number;
  /** Ids of the new issues. Pass them to finishDemoData and the next report so Jira's search sees them at once. */
  issueIds: string[];
  version: string | null;
  warnings: string[];
}

export interface FinishDemoResult {
  links: number;
  transitioned: number;
  approved: number;
  /** Work skipped because the time budget ran out. Call finishDemoData again to do it. */
  remaining: number;
  warnings: string[];
}

interface BulkCreateResponse {
  issues: Array<{ id: string; key: string }>;
  errors: Array<{ failedElementNumber: number; elementErrors?: { errors?: Record<string, string>; errorMessages?: string[] } }>;
}

function labelsFor({ role, safetyClass, testResult }: DemoItem): string[] {
  return [...classificationLabels({ role, safetyClass, testFailed: testResult === 'failed' }), LABELS.demo];
}

async function ensureVersion(req: Requester, project: ProjectInfo, warnings: string[]): Promise<string | null> {
  try {
    const versions = await jira<Array<{ id: string; name: string }>>(req, route`/rest/api/3/project/${project.key}/versions`);
    const existing = versions.find((v) => v.name === DEMO_VERSION);
    if (existing) return existing.id;
    const created = await jira<{ id: string }>(req, route`/rest/api/3/version`, {
      method: 'POST',
      body: { name: DEMO_VERSION, projectId: Number(project.id), description: 'TraceGuard demo release' },
    });
    return created.id;
  } catch (e) {
    warnings.push(`Could not create the "${DEMO_VERSION}" release, so demo issues were not assigned to it (${(e as Error).message}).`);
    return null;
  }
}

/** Issues per bulk request. The batches run in parallel, which is much faster than one request of 30. */
const BULK_BATCH = 10;

async function bulkCreateBatch(
  req: Requester,
  items: DemoItem[],
  projectId: string,
  issueTypeId: string,
  versionId: string | null,
): Promise<BulkCreateResponse> {
  return jira<BulkCreateResponse>(req, route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    body: {
      issueUpdates: items.map((item) => ({
        fields: {
          project: { id: projectId },
          issuetype: { id: issueTypeId },
          summary: item.summary,
          description: toAdf(item.description),
          labels: labelsFor(item),
          ...(versionId ? { fixVersions: [{ id: versionId }] } : {}),
        },
      })),
    },
  });
}

async function bulkCreate(req: Requester, projectId: string, issueTypeId: string, versionId: string | null): Promise<BulkCreateResponse> {
  const batches: DemoItem[][] = [];
  for (let i = 0; i < DEMO_ITEMS.length; i += BULK_BATCH) batches.push(DEMO_ITEMS.slice(i, i + BULK_BATCH));
  const results = await Promise.all(batches.map((items) => bulkCreateBatch(req, items, projectId, issueTypeId, versionId)));
  return { issues: results.flatMap((r) => r.issues), errors: results.flatMap((r) => r.errors) };
}

function describeErrors(res: BulkCreateResponse): string {
  return res.errors
    .slice(0, 3)
    .map((e) => JSON.stringify(e.elementErrors?.errors ?? e.elementErrors?.errorMessages ?? e))
    .join('; ');
}

/** Step 1: creates the CGM demo release and its issues. Stops if demo issues already exist. */
export async function createDemoIssues(req: Requester, projectKey: string): Promise<CreateDemoResult> {
  const key = assertProjectKey(projectKey);
  const warnings: string[] = [];

  const existing = await searchIssues(req, `project = "${key}" AND labels = ${LABELS.demo}`, ['summary'], { limit: 1 });
  if (existing.length > 0) {
    return { alreadyLoaded: true, created: 0, issueIds: [], version: DEMO_VERSION, warnings };
  }

  const project = await getProject(req, key);
  const issueTypeId = pickIssueType(project, ['Task', 'Story']);
  let versionId = await ensureVersion(req, project, warnings);

  let created = await bulkCreate(req, project.id, issueTypeId, versionId);
  if (created.issues.length === 0 && versionId && /fixVersions/i.test(describeErrors(created))) {
    warnings.push('This project does not allow setting a release on new issues, so demo issues have no release.');
    versionId = null;
    created = await bulkCreate(req, project.id, issueTypeId, null);
  }
  if (created.errors.length > 0 || created.issues.length !== DEMO_ITEMS.length) {
    throw new Error(
      `Jira created ${created.issues.length} of ${DEMO_ITEMS.length} demo issues. ${describeErrors(created)}`,
    );
  }

  return {
    alreadyLoaded: false,
    created: created.issues.length,
    issueIds: created.issues.map((i) => i.id),
    version: versionId ? DEMO_VERSION : null,
    warnings,
  };
}

/** Runs tasks with limited concurrency but starts none after the deadline. Returns how many it skipped. */
async function runUntil<T>(items: T[], limit: number, deadline: number, fn: (item: T) => Promise<void>): Promise<number> {
  let skipped = 0;
  await mapLimit(items, limit, async (item) => {
    if (Date.now() >= deadline) {
      skipped++;
      return;
    }
    await fn(item);
  });
  return skipped;
}

/**
 * Step 2: links the demo issues, records test results and writes approvals. Safe to call repeatedly.
 * issueIds come from step 1: Jira's search index lags behind issue creation, and reconciling these ids
 * makes the search return them straight away. The JQL still limits the search to this project's demo issues.
 */
export async function finishDemoData(
  req: Requester,
  projectKey: string,
  accountId: string,
  issueIds: number[] = [],
  budgetMs: number = FINISH_BUDGET_MS,
): Promise<FinishDemoResult> {
  const deadline = Date.now() + budgetMs;
  const key = assertProjectKey(projectKey);
  const warnings: string[] = [];

  const issues = await searchIssues(
    req,
    `project = "${key}" AND labels = ${LABELS.demo}`,
    ['summary', 'status', 'issuelinks'],
    { properties: [APPROVAL_PROPERTY], limit: 100, reconcileIssues: issueIds },
  );
  if (issues.length === 0) {
    throw new Error('Jira has not finished indexing the demo issues yet. Wait a few seconds and click Load demo data again.');
  }

  const plan = planDemoFinish(issues);
  if (plan.missing.length > 0) {
    warnings.push(`${plan.missing.length} demo issues were deleted or renamed, so their links were skipped.`);
  }

  const linkType = plan.links.length > 0 ? await getTraceLinkType(req) : '';

  let untransitioned = 0;
  const approvedAt = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString();

  // The three kinds of work are independent, so they run at the same time.
  const [skippedLinks, skippedTransitions, skippedApprovals] = await Promise.all([
    runUntil(plan.links, 8, deadline, ([outward, inward]) => linkIssues(req, linkType, outward, inward)),
    runUntil(plan.transitions, 6, deadline, async (issueKey) => {
      const { transitions } = await jira<{ transitions: Array<{ id: string; to?: { statusCategory?: { key?: string } } }> }>(
        req,
        route`/rest/api/3/issue/${issueKey}/transitions`,
      );
      const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
      if (!done) {
        untransitioned++;
        return;
      }
      await jira(req, route`/rest/api/3/issue/${issueKey}/transitions`, { method: 'POST', body: { transition: { id: done.id } } });
    }),
    runUntil(plan.approvals, 6, deadline, async ({ issueKey, item }) => {
      await jira(req, route`/rest/api/3/issue/${issueKey}/properties/${APPROVAL_PROPERTY}`, {
        method: 'PUT',
        // A requirement without a class counts as C, the same as when a person approves it.
        body: { approvedBy: accountId, approvedAt, contentHash: demoApprovalHash(item), safetyClass: item.safetyClass ?? 'C' },
      });
    }),
  ]);

  if (untransitioned > 0) {
    warnings.push(`${untransitioned} executed tests could not be moved to a Done status, so they show as not run.`);
  }

  return {
    links: plan.links.length - skippedLinks,
    transitioned: plan.transitions.length - skippedTransitions - untransitioned,
    approved: plan.approvals.length - skippedApprovals,
    remaining: skippedLinks + skippedTransitions + skippedApprovals,
    warnings,
  };
}
