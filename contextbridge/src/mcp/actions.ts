import api, { __getRuntime, route } from '@forge/api';
import { toAdf } from '../core/adf';
import { checkImplementation } from '../core/check';
import { renderCheck, renderContext } from '../core/render';
import { canComment, jira, parseIssueKey } from '../jira/client';
import { CONSENT_HELP, loadForCaller, needsConsent } from '../jira/load';

/**
 * The MCP tools. Each Forge action in the rovo:mcp module is one tool; Forge passes the tool's inputs as the
 * payload and sends the returned string back to the client (Claude Code, Rovo, any MCP client).
 */

interface ToolPayload {
  issueKey?: unknown;
  implementation?: unknown;
  decision?: unknown;
  reason?: unknown;
  /** Where the tool was called from, when Rovo calls it inside Jira. */
  context?: { cloudId?: string; moduleKey?: string; jira?: { issueKey?: string } };
}

interface InvocationContext {
  principal?: { accountId?: string };
  accountId?: string;
}

/** The person calling the tool. Forge puts it in the invocation context and in the runtime. */
function callerAccountId(context: InvocationContext | undefined): string | undefined {
  const fromContext = context?.principal?.accountId ?? context?.accountId;
  if (fromContext) return fromContext;
  try {
    return __getRuntime().aaid ?? undefined;
  } catch {
    return undefined;
  }
}

/** The key the agent sent, or else the work item the user has open in Jira when Rovo calls the tool. */
function issueKeyFrom(payload: ToolPayload): string {
  if (typeof payload.issueKey === 'string' && payload.issueKey.trim()) return parseIssueKey(payload.issueKey);
  if (payload.context?.jira?.issueKey) return parseIssueKey(payload.context.jira.issueKey);
  throw new Error('Send issueKey: the Jira work item key, such as PROJ-123.');
}

function failure(what: string, e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`${what} failed: ${message}`);
  return `ContextBridge could not ${what}. ${message}`;
}

/** Tool get-work-context: everything an agent should know before changing code for a work item. */
export async function getWorkContext(payload: ToolPayload, context?: InvocationContext): Promise<string> {
  try {
    const key = issueKeyFrom(payload);
    const pack = await loadForCaller(key, callerAccountId(context));
    return renderContext(pack);
  } catch (e) {
    return failure('read the work item', e);
  }
}

/** Tool check-implementation: an implementation plan or a git diff, checked against the work item's criteria and decisions. */
export async function checkWork(payload: ToolPayload, context?: InvocationContext): Promise<string> {
  try {
    const key = issueKeyFrom(payload);
    const implementation = typeof payload.implementation === 'string' ? payload.implementation : '';
    if (!implementation.trim()) {
      return 'Send implementation: your implementation plan as text, or the output of `git diff` for your change.';
    }
    const pack = await loadForCaller(key, callerAccountId(context));
    return renderCheck(checkImplementation(pack, implementation));
  } catch (e) {
    return failure('check your implementation', e);
  }
}

const MAX_DECISION = 2000;

/** Tool record-decision: writes a decision made while coding back to the work item, as a Jira decision. */
export async function recordDecision(payload: ToolPayload, context?: InvocationContext): Promise<string> {
  try {
    const key = issueKeyFrom(payload);
    const decision = typeof payload.decision === 'string' ? payload.decision.replace(/\s+/g, ' ').trim() : '';
    const reason = typeof payload.reason === 'string' ? payload.reason.replace(/\s+/g, ' ').trim() : '';
    if (!decision) return 'Send decision: one sentence that states what was decided.';
    if (decision.length + reason.length > MAX_DECISION) return `Keep the decision and reason under ${MAX_DECISION} characters together.`;

    const lines = [`[decision] ${decision}`];
    if (reason) lines.push(`Reason: ${reason}`);
    lines.push('Recorded from a coding session with ContextBridge.');
    const body = toAdf(lines.join('\n'));

    const accountId = callerAccountId(context);
    let posted: { id: string };
    try {
      posted = await jira<{ id: string }>(api.asUser(), route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: { body } });
    } catch (e) {
      if (!needsConsent(e)) throw e;
      if (!accountId) throw new Error(CONSENT_HELP);
      // Write as the app only if this user could have written the comment themselves, and say who asked for it.
      const issue = await jira<{ id: string }>(api.asApp(), route`/rest/api/3/issue/${key}?fields=summary`);
      if (!(await canComment(api.asApp(), accountId, issue.id))) {
        throw new Error(`${key} does not exist, or you do not have permission to comment on it.`);
      }
      const doc = body as { content: unknown[] };
      doc.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'Requested by ' }, { type: 'mention', attrs: { id: accountId } }] });
      posted = await jira<{ id: string }>(api.asApp(), route`/rest/api/3/issue/${key}/comment`, { method: 'POST', body: { body: doc } });
    }
    return [
      `Recorded the decision on ${key} (comment ${posted.id}).`,
      'Call get-work-context again to see it numbered with the other decisions; if it replaces an earlier decision or criterion, ContextBridge will show which.',
    ].join('\n');
  } catch (e) {
    return failure('record the decision', e);
  }
}
