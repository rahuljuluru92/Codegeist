import api, { getAppContext } from '@forge/api';
import Resolver from '@forge/resolver';
import { checkImplementation } from '../core/check';
import { renderCheck, renderContext } from '../core/render';
import { loadDemoData } from '../demo/seed';
import { assertProjectKey, parseIssueKey, siteUrl } from '../jira/client';
import { loadContext, needsConsent } from '../jira/load';
import type { Result, Setup } from '../shared/result';

async function safe<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    // Let Forge show its "Allow access" prompt; that consent is also what MCP clients need for reading as the user.
    if (needsConsent(e)) throw e;
    console.error(e instanceof Error ? e.message : String(e));
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** The project and the issue come from where the module is open, never from the client payload. */
function projectKeyFrom(context: Record<string, any>): string {
  return assertProjectKey(context.extension?.project?.key);
}

function issueKeyFrom(context: Record<string, any>): string {
  return parseIssueKey(context.extension?.issue?.key);
}

const MAX_IMPLEMENTATION = 300_000;

const resolver = new Resolver();

resolver.define('getSetup', () =>
  safe<Setup>(async () => {
    const app = getAppContext();
    return {
      mcpUrl: `https://mcp.atlassian.com/forge/${app.appAri.appId}`,
      environment: app.environmentType,
      siteUrl: await siteUrl(api.asUser()),
    };
  }),
);

resolver.define('loadDemoData', ({ context }) => safe(() => loadDemoData(api.asUser(), projectKeyFrom(context))));

resolver.define('getIssueContext', ({ context }) =>
  safe(async () => {
    const pack = await loadContext(api.asUser(), issueKeyFrom(context), { mode: 'user' });
    return { pack, markdown: renderContext(pack) };
  }),
);

resolver.define('checkIssue', ({ payload, context }) =>
  safe(async () => {
    const implementation = typeof payload?.implementation === 'string' ? payload.implementation : '';
    if (!implementation.trim()) throw new Error('Paste an implementation plan or a git diff first.');
    if (implementation.length > MAX_IMPLEMENTATION) throw new Error('That is too long to check here. Paste a smaller diff, or use the MCP tool.');
    const pack = await loadContext(api.asUser(), issueKeyFrom(context), { mode: 'user' });
    const report = checkImplementation(pack, implementation);
    return { report, markdown: renderCheck(report) };
  }),
);

export const handler = resolver.getDefinitions();
