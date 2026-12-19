import type { Route } from '@forge/api';
import type { JiraIssue } from '../engine/fromJira';
import type { ProjectInfo, Requester } from './client';

type Reply = { status: number; body?: unknown };

/** An in-memory Jira for tests, with just the endpoints TraceGuard calls. New issues get keys CGM-1, CGM-2 and so on. */
export class FakeJira {
  issues = new Map<string, JiraIssue>();
  issueTypes: NonNullable<ProjectInfo['issueTypes']> = [
    { id: 'epic', name: 'Epic', subtask: false, hierarchyLevel: 1 },
    { id: 'story', name: 'Story', subtask: false, hierarchyLevel: 0 },
    { id: 'task', name: 'Task', subtask: false, hierarchyLevel: 0 },
  ];
  /** Every write, as "METHOD path". */
  writes: string[] = [];
  created: Array<Record<string, any>> = [];
  /** Lets a test make Jira refuse a request. */
  refuse: (method: string, path: string, body: any) => Reply | undefined = () => undefined;

  readonly req = {
    requestJira: async (route: Route, init: { method?: string; body?: string } = {}) => {
      const method = init.method ?? 'GET';
      const path = route.value.split('?')[0].replace('/rest/api/3', '');
      const body = init.body ? JSON.parse(init.body) : undefined;
      // Searches and bulk fetches are reads, even though they are sent as POST.
      if (method !== 'GET' && path !== '/search/jql' && path !== '/issue/bulkfetch') this.writes.push(`${method} ${path}`);
      const reply = this.refuse(method, path, body) ?? this.handle(method, path, body);
      return {
        ok: reply.status < 400,
        status: reply.status,
        text: async () => (reply.body === undefined ? '' : JSON.stringify(reply.body)),
      };
    },
  } as unknown as Requester;

  versions: Array<{ id: string; name: string }> = [];

  add(key: string, fields: JiraIssue['fields'], properties: Record<string, unknown> = {}) {
    this.issues.set(key, { id: key.split('-')[1], key, fields: { summary: key, labels: [], issuelinks: [], fixVersions: [], ...fields }, properties });
  }

  link(a: string, b: string) {
    this.issues.get(a)!.fields.issuelinks!.push({ outwardIssue: { key: b } });
    this.issues.get(b)!.fields.issuelinks!.push({ inwardIssue: { key: a } });
  }

  private create(fields: any): { id: string; key: string } {
    const id = String(this.issues.size + 1);
    const fixVersions = (fields.fixVersions ?? []).map((v: { id: string }) => this.versions.find(({ id }) => id === v.id));
    this.add(`CGM-${id}`, { ...fields, fixVersions, status: { statusCategory: { key: 'new' } } });
    return { id, key: `CGM-${id}` };
  }

  /** Understands only the two kinds of query TraceGuard sends: one project, and any of some labels. */
  private search(jql: string): JiraIssue[] {
    const [, project, labels] = /^project = "(\w+)" AND labels (?:=|in) \(?([\w, -]+?)\)?(?: ORDER BY key ASC)?$/.exec(jql)!;
    const wanted = labels.split(', ');
    return [...this.issues.values()].filter((i) => i.key.startsWith(`${project}-`) && i.fields.labels!.some((l) => wanted.includes(l)));
  }

  private handle(method: string, path: string, body: any): Reply {
    if (path === '/issue/bulkfetch') {
      return { status: 200, body: { issues: body.issueIdsOrKeys.flatMap((k: string) => this.issues.get(k) ?? []) } };
    }
    if (path === '/issueLinkType') return { status: 200, body: { issueLinkTypes: [{ name: 'Blocks' }, { name: 'Relates' }] } };
    if (path === '/issueLink') {
      this.link(body.outwardIssue.key, body.inwardIssue.key);
      return { status: 201 };
    }
    if (path === '/version') {
      this.versions.push({ id: String(this.versions.length + 1), name: body.name });
      return { status: 201, body: this.versions.at(-1) };
    }
    if (path.endsWith('/versions')) return { status: 200, body: this.versions };
    if (path === '/search/jql') return { status: 200, body: { issues: this.search(body.jql).slice(0, body.maxResults), isLast: true } };
    if (path.startsWith('/project/')) return { status: 200, body: { id: '1', key: path.split('/')[2], issueTypes: this.issueTypes } };
    if (path === '/issue') {
      this.created.push(body.fields);
      return { status: 201, body: this.create(body.fields) };
    }
    if (path === '/issue/bulk') {
      return { status: 201, body: { issues: body.issueUpdates.map((u: any) => this.create(u.fields)), errors: [] } };
    }
    const [, , key, sub, property] = path.split('/');
    const issue = this.issues.get(key);
    if (!issue) return { status: 404, body: { errorMessages: ['Issue does not exist or you do not have permission to see it.'], errors: {} } };
    if (sub === 'transitions') {
      const categories = ['new', 'indeterminate', 'done'];
      if (method === 'GET') return { status: 200, body: { transitions: categories.map((key) => ({ id: key, to: { statusCategory: { key } } })) } };
      issue.fields.status = { statusCategory: { key: body.transition.id } };
      return { status: 204 };
    }
    if (method === 'GET') return { status: 200, body: issue };
    if (sub === 'properties') issue.properties![property] = body;
    for (const edit of body.update?.labels ?? []) {
      if (edit.add) issue.fields.labels!.push(edit.add);
      else issue.fields.labels = issue.fields.labels!.filter((l) => l !== edit.remove);
    }
    return { status: 204 };
  }
}
