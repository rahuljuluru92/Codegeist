import api from '@forge/api';
import { assembleContext } from '../core/assemble';
import type { ContextPack, RawRelation } from '../core/types';
import {
  browsableIssueIds,
  fieldEditDates,
  findCriteriaFields,
  JiraError,
  mapLimit,
  readChildren,
  readComments,
  readIssue,
  readIssues,
  readRemoteLinks,
  relationsOf,
  siteUrl,
  toRawIssue,
  type JiraIssue,
  type Requester,
} from './client';

/** Linked items read per request; more are listed but not read. */
const MAX_RELATED = 20;

export interface LoadOptions {
  /**
   * 'user' reads as the person calling (asUser). 'app' reads as the app (asApp) and then keeps only what
   * accountId may browse; it is the fallback for MCP calls from users who have not yet granted the app consent.
   */
  mode: 'user' | 'app';
  accountId?: string;
}

const optional = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
  try {
    return await p;
  } catch {
    return fallback;
  }
};

/** Reads a work item, its parent, children, sub-tasks and linked items, and assembles them into one context pack. */
export async function loadContext(req: Requester, key: string, options: LoadOptions): Promise<ContextPack> {
  if (options.mode === 'app' && !options.accountId) throw new Error('Cannot check your Jira permissions: no account id was sent.');
  const criteriaFields = await optional(findCriteriaFields(req), []);

  let focus: JiraIssue;
  try {
    focus = await readIssue(req, key, criteriaFields);
  } catch (e) {
    if (e instanceof JiraError && (e.status === 404 || e.status === 403)) {
      throw new Error(`${key} does not exist, or you do not have permission to see it.`);
    }
    throw e;
  }

  const isEpic = (focus.fields.issuetype?.hierarchyLevel ?? 0) >= 1;
  const [children, references, editDates, baseUrl] = await Promise.all([
    isEpic ? optional(readChildren(req, key), []) : Promise.resolve([]),
    optional(readRemoteLinks(req, key), []),
    optional(fieldEditDates(req, key, criteriaFields), {} as Record<string, string>),
    siteUrl(req),
  ]);

  const refs = relationsOf(focus, children);
  const notes: string[] = [];
  const toRead = [...new Set(refs.map((r) => r.key))].slice(0, MAX_RELATED);
  if (new Set(refs.map((r) => r.key)).size > MAX_RELATED) {
    notes.push(`${key} has more than ${MAX_RELATED} linked items; only the first ${MAX_RELATED} were read.`);
  }
  let related = await optional(readIssues(req, toRead, criteriaFields), [] as JiraIssue[]);

  // As the app, keep only what this user may browse: the focus issue first, then everything linked.
  if (options.mode === 'app') {
    const allowed = await browsableIssueIds(req, options.accountId!, [focus.id, ...related.map((r) => r.id)]);
    if (!allowed.has(focus.id)) throw new Error(`${key} does not exist, or you do not have permission to see it.`);
    related = related.filter((r) => allowed.has(r.id));
  }

  // Bulk reads may leave comments out; fetch them for the items that came without.
  const comments = await mapLimit(related, 6, (r) =>
    r.fields.comment?.comments ? Promise.resolve(r.fields.comment.comments) : optional(readComments(req, r.key), []),
  );
  const hideRestricted = options.mode === 'app';
  const byKey = new Map(related.map((r, i) => [r.key, toRawIssue(r, criteriaFields, { baseUrl, hideRestricted, comments: comments[i] })]));

  const relations: RawRelation[] = refs.map((r) => ({
    key: r.key,
    relationship: r.relationship,
    issue: byKey.get(r.key) ?? null,
    summary: options.mode === 'app' && !byKey.has(r.key) ? undefined : r.summary,
    status: options.mode === 'app' && !byKey.has(r.key) ? undefined : r.status,
    statusCategory: r.statusCategory,
    type: options.mode === 'app' && !byKey.has(r.key) ? undefined : r.type,
  }));

  const raw = toRawIssue(focus, criteriaFields, { baseUrl, hideRestricted, editDates });
  return assembleContext(raw, relations, references, notes);
}

/** True when Forge could not act as the user because they have not granted the app access yet. */
export function needsConsent(e: unknown): boolean {
  const err = e as { name?: string; message?: string } | undefined;
  return err?.name === 'NEEDS_AUTHENTICATION_ERR' || /NEEDS_AUTHENTICATION/i.test(err?.message ?? '');
}

export const CONSENT_HELP =
  'ContextBridge needs your one-time permission in Jira. Open any Jira work item, open the ContextBridge panel, and select "Allow access". Then try again.';

/**
 * Reads as the user. If the user has not granted the app access yet (a known gap for MCP calls), reads as the app
 * and filters by the user's own browse permission, as Atlassian's docs recommend.
 */
export async function loadForCaller(key: string, accountId: string | undefined): Promise<ContextPack> {
  try {
    return await loadContext(api.asUser(), key, { mode: 'user' });
  } catch (e) {
    if (!needsConsent(e)) throw e;
    if (!accountId) throw new Error(CONSENT_HELP);
    console.log('asUser needs consent; reading as the app with permission checks');
    return loadContext(api.asApp(), key, { mode: 'app', accountId });
  }
}
