import api, { route, type Route } from '@forge/api';
import { APPROVAL_PROPERTY, ARTIFACT_JQL_LABELS, symmetriseLinks, toArtifact, type JiraIssue } from '../engine/fromJira';
import { evaluate, traceIssue } from '../engine/rules';
import type { Artifact, IssueTrace, ReadinessReport } from '../engine/types';

export type Requester = ReturnType<typeof api.asUser>;

export class JiraError extends Error {
  constructor(message: string, readonly status: number, readonly fieldErrors: Record<string, string> = {}) {
    super(message);
  }
}

/** Turns a failed response into an error a person can act on, using Jira's own messages when it sends them. */
function toJiraError(method: string, status: number, text: string): JiraError {
  try {
    const body = JSON.parse(text) as { errorMessages?: string[]; errors?: Record<string, string> };
    const fieldErrors = body.errors ?? {};
    const messages = [...(body.errorMessages ?? []), ...Object.entries(fieldErrors).map(([field, m]) => `${field}: ${m}`)];
    if (messages.length > 0) return new JiraError(`Jira refused the request (${status}). ${messages.join(' ')}`, status, fieldErrors);
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return new JiraError(`Jira ${method} request failed (${status}): ${text.slice(0, 400)}`, status);
}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,254}$/;
const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const MAX_ARTIFACTS = 1000;
/** Jira's limit for reconcileIssues in one search request. */
export const MAX_RECONCILE_IDS = 50;

export function assertProjectKey(key: unknown): string {
  if (typeof key !== 'string' || !PROJECT_KEY.test(key)) throw new Error(`"${String(key)}" is not a valid Jira project key.`);
  return key;
}

/** "CGM-12" -> "CGM" */
export function projectKeyOf(issueKey: string): string {
  return issueKey.slice(0, issueKey.lastIndexOf('-'));
}

export function assertIssueKey(key: unknown): string {
  const k = typeof key === 'string' ? key.trim().toUpperCase() : '';
  if (!ISSUE_KEY.test(k)) throw new Error(`"${String(key)}" is not a valid Jira issue key.`);
  return k;
}

/**
 * Reads a list of Jira issue ids sent by the page. Anything malformed is dropped.
 * The ids only make a search include just-written issues; the JQL still decides which issues are read.
 */
export function parseIssueIds(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN))
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .slice(0, MAX_RECONCILE_IDS);
}

export async function jira<T>(req: Requester, path: Route, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await req.requestJira(path, {
    method: init.method ?? 'GET',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  if (!res.ok) throw toJiraError(init.method ?? 'GET', res.status, text);
  return (text ? JSON.parse(text) : undefined) as T;
}

interface SearchResponse {
  issues: JiraIssue[];
  nextPageToken?: string;
  isLast?: boolean;
}

/** Runs a JQL search with the enhanced search API, following pagination. */
export async function searchIssues(
  req: Requester,
  jql: string,
  fields: string[],
  options: {
    properties?: string[];
    limit?: number;
    /** Ids of issues just created or changed. Jira's search index lags; these are returned up to date. */
    reconcileIssues?: number[];
  } = {},
): Promise<JiraIssue[]> {
  const limit = options.limit ?? MAX_ARTIFACTS;
  const issues: JiraIssue[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await jira<SearchResponse>(req, route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: {
        jql,
        fields,
        properties: options.properties ?? [],
        maxResults: Math.min(100, limit - issues.length),
        ...(options.reconcileIssues?.length ? { reconcileIssues: options.reconcileIssues.slice(0, MAX_RECONCILE_IDS) } : {}),
        ...(nextPageToken ? { nextPageToken } : {}),
      },
    });
    issues.push(...page.issues);
    nextPageToken = page.isLast ? undefined : page.nextPageToken;
  } while (nextPageToken && issues.length < limit);
  return issues;
}

const ARTIFACT_FIELDS = ['summary', 'description', 'labels', 'status', 'issuelinks', 'fixVersions'];

export async function fetchArtifacts(req: Requester, projectKey: string, reconcileIssues: number[] = []): Promise<Artifact[]> {
  const jql = `project = "${assertProjectKey(projectKey)}" AND labels in (${ARTIFACT_JQL_LABELS.join(', ')}) ORDER BY key ASC`;
  const issues = await searchIssues(req, jql, ARTIFACT_FIELDS, { properties: [APPROVAL_PROPERTY], reconcileIssues });
  return symmetriseLinks(issues.map(toArtifact).filter((a): a is Artifact => a !== null));
}

export async function buildReport(
  req: Requester,
  projectKey: string,
  version: string | null,
  reconcileIssues: number[] = [],
): Promise<ReadinessReport> {
  return evaluate(await fetchArtifacts(req, projectKey, reconcileIssues), { version });
}

/** Jira's limit for one bulk fetch request. */
const MAX_BULK_FETCH = 100;

async function fetchArtifactsByKey(req: Requester, keys: string[]): Promise<Artifact[]> {
  const batches: string[][] = [];
  for (let i = 0; i < keys.length; i += MAX_BULK_FETCH) batches.push(keys.slice(i, i + MAX_BULK_FETCH));
  const pages = await Promise.all(
    batches.map((issueIdsOrKeys) =>
      jira<{ issues: JiraIssue[] }>(req, route`/rest/api/3/issue/bulkfetch`, {
        method: 'POST',
        body: { issueIdsOrKeys, fields: ARTIFACT_FIELDS, properties: [APPROVAL_PROPERTY] },
      }),
    ),
  );
  return pages.flatMap((p) => p.issues).map(toArtifact).filter((a): a is Artifact => a !== null);
}

export interface TracedIssue {
  issue: JiraIssue;
  /** Null when the issue has no TraceGuard role. */
  trace: IssueTrace | null;
}

/**
 * Reads one issue and its trace. Issues are read directly, not searched, so a change made a moment ago is
 * already visible (Jira's search index lags). Like the release report, it only counts links inside the project.
 */
export async function readIssueTrace(req: Requester, issueKey: string): Promise<TracedIssue> {
  const requested = assertIssueKey(issueKey);
  const issue = await jira<JiraIssue>(
    req,
    route`/rest/api/3/issue/${requested}?fields=${ARTIFACT_FIELDS.join(',')}&properties=${APPROVAL_PROPERTY}`,
  );
  const focus = toArtifact(issue);
  if (!focus) return { issue, trace: null };

  const inProject = (key: string) => projectKeyOf(key) === projectKeyOf(focus.key);
  const linkedKeys = focus.linkedKeys.filter(inProject);
  const linked = await fetchArtifactsByKey(req, linkedKeys);
  // Whether a linked risk control is verified depends on its own tests, one link further out.
  const seen = new Set([focus.key, ...linkedKeys]);
  const controlLinks = linked.filter((a) => a.role === 'risk_control').flatMap((a) => a.linkedKeys);
  const further = await fetchArtifactsByKey(req, [...new Set(controlLinks)].filter((k) => inProject(k) && !seen.has(k)));

  return { issue, trace: traceIssue(focus.key, symmetriseLinks([focus, ...linked, ...further])) };
}

export interface ProjectInfo {
  id: string;
  key: string;
  issueTypes?: Array<{ id: string; name: string; subtask: boolean; hierarchyLevel?: number }>;
}

export function getProject(req: Requester, projectKey: string): Promise<ProjectInfo> {
  return jira<ProjectInfo>(req, route`/rest/api/3/project/${assertProjectKey(projectKey)}`);
}

/** The id of a standard issue type (no epics or subtasks), taking the first preferred name the project has. */
export function pickIssueType(project: ProjectInfo, preferredNames: string[]): string {
  const types = (project.issueTypes ?? []).filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0);
  const preferred = preferredNames.map((name) => types.find((t) => t.name === name)).find((t) => t !== undefined);
  const type = preferred ?? types[0];
  if (!type) throw new Error(`Project ${project.key} has no standard issue type that TraceGuard can use.`);
  return type.id;
}

/** The link type TraceGuard creates trace links with. Any type counts when reading. */
export async function getTraceLinkType(req: Requester): Promise<string> {
  const { issueLinkTypes } = await jira<{ issueLinkTypes: Array<{ name: string }> }>(req, route`/rest/api/3/issueLinkType`);
  const linkType = issueLinkTypes.find((t) => t.name === 'Relates') ?? issueLinkTypes[0];
  if (!linkType) throw new Error('Issue linking is turned off on this site, and TraceGuard needs links to trace evidence.');
  return linkType.name;
}

export async function linkIssues(req: Requester, linkType: string, outward: string, inward: string): Promise<void> {
  await jira(req, route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: { type: { name: linkType }, outwardIssue: { key: outward }, inwardIssue: { key: inward } },
  });
}

export interface VersionInfo {
  id: string;
  name: string;
  released: boolean;
  archived: boolean;
}

export async function listVersions(req: Requester, projectKey: string): Promise<VersionInfo[]> {
  const versions = await jira<VersionInfo[]>(req, route`/rest/api/3/project/${assertProjectKey(projectKey)}/versions`);
  return versions.filter((v) => !v.archived);
}

/** Runs fn over items with at most `limit` in flight. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}
