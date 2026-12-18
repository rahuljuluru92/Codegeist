import type { Route } from '@forge/api';
import { describe, expect, it } from 'vitest';
import type { Requester } from '../jira/client';
import { DEMO_ITEMS, DEMO_LABEL } from './dataset';
import { loadDemoData, pickType } from './seed';

const TYPES = [
  { id: '1', name: 'Epic', hierarchyLevel: 1 },
  { id: '2', name: 'Story', hierarchyLevel: 0 },
  { id: '3', name: 'Task', hierarchyLevel: 0 },
  { id: '4', name: 'Bug', hierarchyLevel: 0 },
  { id: '5', name: 'Subtask', subtask: true, hierarchyLevel: -1 },
];

interface Call {
  method: string;
  url: string;
  body?: any;
}

/** A Jira that creates issues CB-1, CB-2... and, like the real one, may store a link the other way round. */
function fakeJira(options: { existing?: boolean; reversedLinks?: boolean; parentRejected?: boolean } = {}) {
  const calls: Call[] = [];
  let next = 1;
  const links: Array<{ id: string; type: string; outward: string; inward: string }> = [];
  const respond = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
  const req: Requester = {
    requestJira: (async (path: Route, init?: { method?: string; body?: string }) => {
      const url = (path as unknown as { value: string }).value;
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (url === '/rest/api/3/search/jql') {
        return respond(200, { issues: options.existing ? [{ key: 'CB-7', fields: { summary: DEMO_ITEMS[1].summary } }] : [] });
      }
      if (url.startsWith('/rest/api/3/project/CB')) return respond(200, { id: '100', key: 'CB', issueTypes: TYPES });
      if (url === '/rest/api/3/issue' && method === 'POST') {
        const id = next++;
        return respond(201, { id: String(1000 + id), key: `CB-${id}` });
      }
      if (url === '/rest/api/3/issue/bulk') {
        const updates = body.issueUpdates as Array<{ fields: { parent?: unknown } }>;
        if (options.parentRejected && updates.some((u) => u.fields.parent)) {
          return respond(201, { issues: [], errors: [{ elementErrors: { errors: { parent: 'Not allowed' } } }] });
        }
        return respond(201, {
          issues: updates.map(() => {
            const id = next++;
            return { id: String(1000 + id), key: `CB-${id}` };
          }),
          errors: [],
        });
      }
      if (url === '/rest/api/3/issueLink' && method === 'POST') {
        const [outward, inward] = options.reversedLinks
          ? [body.inwardIssue.key, body.outwardIssue.key]
          : [body.outwardIssue.key, body.inwardIssue.key];
        links.push({ id: String(links.length + 1), type: body.type.name, outward, inward });
        return respond(201, {});
      }
      if (url.startsWith('/rest/api/3/issueLink/') && method === 'DELETE') {
        const id = url.split('/').pop();
        links.splice(links.findIndex((l) => l.id === id), 1);
        return respond(204, '');
      }
      const issueLinks = url.match(/^\/rest\/api\/3\/issue\/(CB-\d+)\?fields=issuelinks/);
      if (issueLinks) {
        const key = issueLinks[1];
        const names: Record<string, [string, string]> = { Blocks: ['blocks', 'is blocked by'], Relates: ['relates to', 'relates to'] };
        return respond(200, {
          fields: {
            issuelinks: links
              .filter((l) => l.outward === key || l.inward === key)
              .map((l) => ({
                id: l.id,
                type: { name: l.type, outward: names[l.type][0], inward: names[l.type][1] },
                ...(l.outward === key ? { outwardIssue: { key: l.inward } } : { inwardIssue: { key: l.outward } }),
              })),
          },
        });
      }
      if (/\/comment$/.test(url) || /\/remotelink$/.test(url)) return respond(201, { id: '1' });
      if (/\/transitions$/.test(url)) {
        return method === 'GET' ? respond(200, { transitions: [{ id: '31', to: { statusCategory: { key: 'done' } } }] }) : respond(204, '');
      }
      return respond(404, { errorMessages: [`Unexpected ${method} ${url}`] });
    }) as unknown as Requester['requestJira'],
  };
  return { req, calls, links };
}

describe('pickType', () => {
  it('prefers the named type, then any standard type', () => {
    expect(pickType(TYPES, DEMO_ITEMS[0])?.name).toBe('Epic');
    expect(pickType(TYPES, DEMO_ITEMS[1])?.name).toBe('Story');
    expect(pickType([{ id: '9', name: 'Work item', hierarchyLevel: 0 }], DEMO_ITEMS[3])?.name).toBe('Work item');
    expect(pickType([{ id: '9', name: 'Work item', hierarchyLevel: 0 }], DEMO_ITEMS[0])).toBeUndefined();
  });
});

describe('loadDemoData', () => {
  it('creates the five items with the story under the epic, then links, comments and the web link', async () => {
    const { req, calls, links } = fakeJira();
    const result = await loadDemoData(req, 'CB');
    expect(result.warnings).toEqual([]);
    expect(result.keys).toEqual({ epic: 'CB-1', story: 'CB-2', spike: 'CB-3', bug: 'CB-4', blocker: 'CB-5' });
    expect(result.storyKey).toBe('CB-2');

    const bulk = calls.find((c) => c.url === '/rest/api/3/issue/bulk')!;
    const story = bulk.body.issueUpdates[0].fields;
    expect(story.parent).toEqual({ id: '1001' });
    expect(story.labels).toEqual([DEMO_LABEL]);

    expect(links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'Relates', outward: 'CB-2', inward: 'CB-3' }),
        expect.objectContaining({ type: 'Blocks', outward: 'CB-5', inward: 'CB-2' }),
      ]),
    );
    const comments = calls.filter((c) => c.url.endsWith('/comment'));
    expect(comments.map((c) => c.url)).toEqual(['/rest/api/3/issue/CB-2/comment', '/rest/api/3/issue/CB-2/comment']);
    expect(JSON.stringify(comments[1].body)).toContain('decisionItem');
    expect(calls.some((c) => c.url === '/rest/api/3/issue/CB-3/transitions' && c.method === 'POST')).toBe(true);
  });

  it('turns a link Jira stored the other way round', async () => {
    const { req, links } = fakeJira({ reversedLinks: true });
    await loadDemoData(req, 'CB');
    expect(links.find((l) => l.type === 'Blocks')).toEqual(expect.objectContaining({ outward: 'CB-5', inward: 'CB-2' }));
  });

  it('creates the story without a parent when the space refuses one', async () => {
    const { req } = fakeJira({ parentRejected: true });
    const result = await loadDemoData(req, 'CB');
    expect(result.storyKey).toBeTruthy();
    expect(result.warnings[0]).toMatch(/without a parent/);
  });

  it('does nothing when the demo is already loaded', async () => {
    const { req, calls } = fakeJira({ existing: true });
    const result = await loadDemoData(req, 'CB');
    expect(result).toEqual(expect.objectContaining({ alreadyLoaded: true, storyKey: 'CB-7' }));
    expect(calls.filter((c) => c.method === 'POST' && c.url !== '/rest/api/3/search/jql')).toEqual([]);
  });

  it('refuses a project key that is not one', async () => {
    await expect(loadDemoData(fakeJira().req, 'cb; DROP')).rejects.toThrow(/not a valid Jira project key/);
  });
});
