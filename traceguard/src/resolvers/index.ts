import api from '@forge/api';
import Resolver from '@forge/resolver';
import { createDemoIssues, finishDemoData } from '../demo/seed';
import { assertIssueKey, assertProjectKey, buildReport, listVersions, parseIssueIds, readIssueTrace } from '../jira/client';
import { approveRequirement, classifyIssue, parseClassification } from '../jira/evidence';
import type { Result } from '../shared/constants';

async function safe<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    console.error(e);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The project comes from where the page is open, never from the client payload. */
function projectKeyFrom(context: Record<string, any>): string {
  return assertProjectKey(context.extension?.project?.key);
}

/** Likewise, the issue panel only ever works on the issue it is open on. */
function issueKeyFrom(context: Record<string, any>): string {
  return assertIssueKey(context.extension?.issue?.key);
}

const resolver = new Resolver();

// ---- Project page ----

resolver.define('getVersions', ({ context }) => safe(() => listVersions(api.asUser(), projectKeyFrom(context))));

resolver.define('getReport', ({ payload, context }) =>
  safe(() => {
    const version = typeof payload?.version === 'string' && payload.version.length > 0 ? payload.version : null;
    return buildReport(api.asUser(), projectKeyFrom(context), version, parseIssueIds(payload?.reconcileIssueIds));
  }),
);

// Loading the demo is split into two calls so each stays well inside Forge's 25-second limit.
resolver.define('createDemoIssues', ({ context }) => safe(() => createDemoIssues(api.asUser(), projectKeyFrom(context))));

resolver.define('finishDemoData', ({ payload, context }) =>
  safe(() => finishDemoData(api.asUser(), projectKeyFrom(context), context.accountId, parseIssueIds(payload?.issueIds))),
);

resolver.define('approveRequirement', ({ payload, context }) =>
  safe(() => approveRequirement(api.asUser(), payload?.issueKey, context.accountId)),
);

// ---- Issue panel ----

resolver.define('getIssueTrace', ({ context }) =>
  safe(async () => (await readIssueTrace(api.asUser(), issueKeyFrom(context))).trace),
);

resolver.define('classifyIssue', ({ payload, context }) =>
  safe(async () => {
    const issueKey = issueKeyFrom(context);
    await classifyIssue(api.asUser(), issueKey, parseClassification(payload));
    return (await readIssueTrace(api.asUser(), issueKey)).trace;
  }),
);

resolver.define('approveIssue', ({ context }) =>
  safe(async () => {
    const issueKey = issueKeyFrom(context);
    await approveRequirement(api.asUser(), issueKey, context.accountId);
    return (await readIssueTrace(api.asUser(), issueKey)).trace;
  }),
);

export const handler = resolver.getDefinitions();
