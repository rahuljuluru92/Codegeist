import api, { route, type Route } from '@forge/api';
import type { RawComment, RawIssue, RawReference, RichText } from '../core/types';

/** What both api.asUser() and api.asApp() offer; all ContextBridge needs is requestJira. */
export type Requester = Pick<ReturnType<typeof api.asApp>, 'requestJira'>;

export class JiraError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Turns a failed response into an error a person can act on, using Jira's own messages when it sends them. */
function toJiraError(method: string, status: number, text: string): JiraError {
  try {
    const body = JSON.parse(text) as { errorMessages?: string[]; errors?: Record<string, string> };
    const messages = [...(body.errorMessages ?? []), ...Object.entries(body.errors ?? {}).map(([f, m]) => `${f}: ${m}`)];
    if (messages.length > 0) return new JiraError(`Jira refused the request (${status}). ${messages.join(' ')}`, status);
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return new JiraError(`Jira ${method} request failed (${status}): ${text.slice(0, 300)}`, status);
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

const ISSUE_KEY = /\b([A-Z][A-Z0-9_]{0,254}-\d{1,9})\b/;
const PROJECT_KEY = /^[A-Z][A-Z0-9_]{0,254}$/;

/**
 * The work item key in what an agent sends: "DEMO-2", "demo-2", a branch name such as "feature/DEMO-2-lockout"
 * or a Jira URL.
 */
export function parseIssueKey(input: unknown): string {
  const text = typeof input === 'string' ? input.trim() : '';
  const m = text.toUpperCase().match(ISSUE_KEY);
  if (!m) throw new Error(`"${text.slice(0, 80)}" does not contain a Jira work item key such as PROJ-123.`);
  return m[1];
}

export function assertProjectKey(key: unknown): string {
  if (typeof key !== 'string' || !PROJECT_KEY.test(key)) throw new Error(`"${String(key)}" is not a valid Jira project key.`);
  return key;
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

// ---- Reading issues ----

const CRITERIA_FIELD_NAME = /acceptance\s*criteri|definition\s*of\s*done|acceptance\s*tests?/i;

export interface FieldRef {
  id: string;
  name: string;
}

/** Custom fields that hold acceptance criteria on this site, such as "Acceptance criteria" or "Definition of Done". */
export async function findCriteriaFields(req: Requester): Promise<FieldRef[]> {
  const fields = await jira<Array<{ id: string; name: string; custom?: boolean }>>(req, route`/rest/api/3/field`);
  return fields
    .filter((f) => f.custom && CRITERIA_FIELD_NAME.test(f.name))
    .slice(0, 3)
    .map((f) => ({ id: f.id, name: f.name }));
}

interface JiraUser {
  displayName?: string;
}

interface JiraComment {
  id: string;
  author?: JiraUser;
  created: string;
  updated?: string;
  body?: RichText;
  visibility?: { type: string; value: string };
}

interface LinkedRef {
  key: string;
  fields?: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } }; issuetype?: { name?: string } };
}

export interface JiraIssue {
  id: string;
  key: string;
  fields: {
    summary?: string;
    description?: RichText;
    status?: { name?: string; statusCategory?: { key?: string } };
    issuetype?: { name?: string; subtask?: boolean; hierarchyLevel?: number };
    priority?: { name?: string };
    labels?: string[];
    components?: Array<{ name: string }>;
    fixVersions?: Array<{ name: string }>;
    created?: string;
    updated?: string;
    comment?: { comments?: JiraComment[]; total?: number };
    parent?: LinkedRef;
    subtasks?: LinkedRef[];
    issuelinks?: Array<{
      type: { name: string; inward: string; outward: string };
      inwardIssue?: LinkedRef;
      outwardIssue?: LinkedRef;
    }>;
    [custom: string]: unknown;
  };
}

const BASE_FIELDS = ['summary', 'description', 'status', 'issuetype', 'priority', 'labels', 'components', 'fixVersions', 'created', 'updated', 'comment'];
const FOCUS_FIELDS = [...BASE_FIELDS, 'parent', 'subtasks', 'issuelinks'];

export function fieldsFor(focus: boolean, criteriaFields: FieldRef[]): string[] {
  return [...(focus ? FOCUS_FIELDS : BASE_FIELDS), ...criteriaFields.map((f) => f.id)];
}

export function readIssue(req: Requester, key: string, criteriaFields: FieldRef[]): Promise<JiraIssue> {
  return jira<JiraIssue>(req, route`/rest/api/3/issue/${key}?fields=${fieldsFor(true, criteriaFields).join(',')}`);
}

/** Up to 100 issues in one request. Missing or unreadable keys are left out, as Jira does. */
export async function readIssues(req: Requester, keys: string[], criteriaFields: FieldRef[]): Promise<JiraIssue[]> {
  if (keys.length === 0) return [];
  const res = await jira<{ issues?: JiraIssue[] }>(req, route`/rest/api/3/issue/bulkfetch`, {
    method: 'POST',
    body: { issueIdsOrKeys: keys.slice(0, 100), fields: fieldsFor(false, criteriaFields) },
  });
  return res.issues ?? [];
}

/** Comments of one issue, newest last. Used when a bulk read did not include them. */
export async function readComments(req: Requester, key: string): Promise<JiraComment[]> {
  const res = await jira<{ comments?: JiraComment[] }>(req, route`/rest/api/3/issue/${key}/comment?maxResults=100&orderBy=created`);
  return res.comments ?? [];
}

export async function readChildren(req: Requester, key: string): Promise<LinkedRef[]> {
  const res = await jira<{ issues?: LinkedRef[] }>(req, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: { jql: `parent = "${key}" ORDER BY created ASC`, fields: ['summary', 'status', 'issuetype'], maxResults: 20 },
  });
  return res.issues ?? [];
}

export async function readRemoteLinks(req: Requester, key: string): Promise<RawReference[]> {
  const links = await jira<Array<{ object?: { url?: string; title?: string }; application?: { name?: string }; relationship?: string }>>(
    req,
    route`/rest/api/3/issue/${key}/remotelink`,
  );
  return links
    .filter((l) => l.object?.url)
    .map((l) => ({ title: l.object?.title ?? l.object!.url!, url: l.object!.url!, kind: l.application?.name ?? l.relationship ?? 'Web link' }));
}

/**
 * When the description and each criteria field were last edited, from the issue's history (latest 100 changes).
 * Keys are "description" and custom field ids. Fields never edited are left out.
 */
export async function fieldEditDates(req: Requester, key: string, criteriaFields: FieldRef[]): Promise<Record<string, string>> {
  type Page = { total?: number; values?: Array<{ created: string; items?: Array<{ field?: string; fieldId?: string }> }> };
  const first = await jira<Page>(req, route`/rest/api/3/issue/${key}/changelog?maxResults=100`);
  let values = first.values ?? [];
  if ((first.total ?? 0) > values.length) {
    const start = Math.max(0, (first.total ?? 0) - 100);
    values = (await jira<Page>(req, route`/rest/api/3/issue/${key}/changelog?startAt=${start}&maxResults=100`)).values ?? [];
  }
  const wanted = new Map<string, string>([['description', 'description'], ...criteriaFields.flatMap((f) => [[f.id, f.id], [f.name, f.id]] as Array<[string, string]>)]);
  const dates: Record<string, string> = {};
  for (const h of values) {
    for (const item of h.items ?? []) {
      const id = wanted.get(item.fieldId ?? '') ?? wanted.get(item.field ?? '');
      const at = iso(h.created) ?? h.created;
      if (id && (!dates[id] || at > dates[id])) dates[id] = at;
    }
  }
  return dates;
}

export async function siteUrl(req: Requester): Promise<string | undefined> {
  try {
    const info = await jira<{ baseUrl?: string }>(req, route`/rest/api/3/serverInfo`);
    return info.baseUrl;
  } catch {
    return undefined;
  }
}

/**
 * Which of these issues a user may browse. Used only when ContextBridge has to read as the app, so that the
 * answer still contains nothing the user could not see in Jira.
 */
export async function browsableIssueIds(appReq: Requester, accountId: string, issueIds: string[]): Promise<Set<string>> {
  if (issueIds.length === 0) return new Set();
  const res = await jira<{ projectPermissions?: Array<{ permission: string; issues?: number[] }> }>(appReq, route`/rest/api/3/permissions/check`, {
    method: 'POST',
    body: { accountId, projectPermissions: [{ permissions: ['BROWSE_PROJECTS'], issues: issueIds.map(Number) }] },
  });
  const allowed = res.projectPermissions?.find((p) => p.permission === 'BROWSE_PROJECTS')?.issues ?? [];
  return new Set(allowed.map(String));
}

/** Whether a user may comment on an issue. */
export async function canComment(appReq: Requester, accountId: string, issueId: string): Promise<boolean> {
  const res = await jira<{ projectPermissions?: Array<{ permission: string; issues?: number[] }> }>(appReq, route`/rest/api/3/permissions/check`, {
    method: 'POST',
    body: { accountId, projectPermissions: [{ permissions: ['BROWSE_PROJECTS', 'ADD_COMMENTS'], issues: [Number(issueId)] }] },
  });
  const has = (p: string) => (res.projectPermissions?.find((x) => x.permission === p)?.issues ?? []).map(String).includes(issueId);
  return has('BROWSE_PROJECTS') && has('ADD_COMMENTS');
}

// ---- Converting ----

/**
 * Jira sends times in the reader's time zone ("+0530", "-0800"), so comparing them as text can put them in the
 * wrong order. Everything is turned into UTC ISO strings here, once.
 */
export function iso(date: string | undefined): string | undefined {
  if (!date) return undefined;
  const t = Date.parse(date);
  return Number.isNaN(t) ? date : new Date(t).toISOString();
}

function toComments(comments: JiraComment[], hideRestricted: boolean): RawComment[] {
  return comments
    .filter((c) => !(hideRestricted && c.visibility))
    .map((c) => ({
      id: c.id,
      author: c.author?.displayName ?? 'someone',
      created: iso(c.created) ?? c.created,
      updated: iso(c.updated),
      body: c.body ?? null,
      restricted: !!c.visibility,
    }));
}

export function toRawIssue(
  issue: JiraIssue,
  criteriaFields: FieldRef[],
  options: { baseUrl?: string; hideRestricted?: boolean; comments?: JiraComment[]; editDates?: Record<string, string> } = {},
): RawIssue {
  const f = issue.fields;
  return {
    key: issue.key,
    id: issue.id,
    summary: f.summary ?? '',
    type: f.issuetype?.name ?? '',
    status: f.status?.name ?? '',
    statusCategory: f.status?.statusCategory?.key ?? '',
    priority: f.priority?.name,
    labels: f.labels ?? [],
    components: (f.components ?? []).map((c) => c.name),
    fixVersions: (f.fixVersions ?? []).map((v) => v.name),
    created: iso(f.created),
    updated: iso(f.updated),
    descriptionDate: iso(options.editDates?.description ?? f.created),
    description: f.description ?? null,
    criteriaFields: criteriaFields
      .filter((cf) => f[cf.id] != null)
      .map((cf) => ({ name: cf.name, value: f[cf.id] as RichText, date: iso(options.editDates?.[cf.id] ?? f.created) })),
    comments: toComments(options.comments ?? f.comment?.comments ?? [], options.hideRestricted ?? false),
    url: options.baseUrl ? `${options.baseUrl}/browse/${issue.key}` : undefined,
  };
}

export interface RelationRef {
  key: string;
  relationship: string;
  summary?: string;
  status?: string;
  statusCategory?: string;
  type?: string;
}

/** Everything the focus issue points at: parent, sub-tasks, children (for epics) and issue links. */
export function relationsOf(issue: JiraIssue, children: LinkedRef[] = []): RelationRef[] {
  const out: RelationRef[] = [];
  const ref = (l: LinkedRef, relationship: string): RelationRef => ({
    key: l.key,
    relationship,
    summary: l.fields?.summary,
    status: l.fields?.status?.name,
    statusCategory: l.fields?.status?.statusCategory?.key,
    type: l.fields?.issuetype?.name,
  });
  if (issue.fields.parent) out.push(ref(issue.fields.parent, 'parent'));
  for (const link of issue.fields.issuelinks ?? []) {
    if (link.outwardIssue) out.push(ref(link.outwardIssue, link.type.outward));
    if (link.inwardIssue) out.push(ref(link.inwardIssue, link.type.inward));
  }
  for (const s of issue.fields.subtasks ?? []) out.push(ref(s, 'subtask'));
  for (const c of children) out.push(ref(c, 'child'));
  const seen = new Set<string>();
  return out.filter((r) => r.key !== issue.key && !seen.has(`${r.key}|${r.relationship}`) && seen.add(`${r.key}|${r.relationship}`));
}
