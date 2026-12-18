import type { Route } from '@forge/api';
import { describe, expect, it } from 'vitest';
import type { RawIssue } from '../core/types';
import { DEMO_REFERENCE, type DemoRole } from '../demo/dataset';
import { demoIssue, KEYS } from '../test/fixtures';
import { iso, parseIssueKey, type JiraIssue, type Requester } from './client';
import { loadContext, needsConsent } from './load';

/** Jira as the demo data looks after "Load demo data", answering only the requests ContextBridge makes. */
function jiraIssue(role: DemoRole, raw: RawIssue = demoIssue(role)): JiraIssue {
  return {
    id: raw.id,
    key: raw.key,
    fields: {
      summary: raw.summary,
      description: raw.description,
      status: { name: raw.status, statusCategory: { key: raw.statusCategory } },
      issuetype: { name: raw.type, hierarchyLevel: role === 'epic' ? 1 : 0 },
      labels: raw.labels,
      components: [],
      fixVersions: [],
      // Jira sends times in the reader's time zone; these say the same instants as the fixtures.
      created: '2026-12-01T01:00:00.000-0800',
      updated: '2026-12-12T21:00:00.000+0530',
      comment: {
        comments: raw.comments.map((c) => ({
          id: c.id,
          author: { displayName: c.author },
          created: c.created,
          body: c.body,
        })),
      },
    },
  };
}

const linkRef = (role: DemoRole) => {
  const raw = demoIssue(role);
  return { key: raw.key, fields: { summary: raw.summary, status: { name: raw.status, statusCategory: { key: raw.statusCategory } }, issuetype: { name: raw.type } } };
};

interface FakeOptions {
  /** Issue ids the caller may browse, for permission checks made as the app. */
  browsable?: string[];
  /** A restricted comment added to the spike. */
  restrictedComment?: boolean;
  changelog?: Array<{ created: string; items: Array<{ field?: string; fieldId?: string }> }>;
  missing?: boolean;
}

function fakeJira(options: FakeOptions = {}): Requester & { calls: string[] } {
  const calls: string[] = [];
  const story = jiraIssue('story');
  story.fields.parent = linkRef('epic');
  story.fields.issuelinks = [
    { type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, outwardIssue: linkRef('spike') },
    { type: { name: 'Relates', inward: 'relates to', outward: 'relates to' }, outwardIssue: linkRef('bug') },
    { type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' }, inwardIssue: linkRef('blocker') },
  ];
  const others = (['epic', 'spike', 'bug', 'blocker'] as DemoRole[]).map((r) => jiraIssue(r));
  const spike = others.find((o) => o.key === KEYS.spike)!;
  if (options.restrictedComment) {
    spike.fields.comment!.comments!.push({
      id: '29999',
      author: { displayName: 'Security team' },
      created: '2026-12-09T10:00:00.000+0000',
      body: 'Decision: internal only, keep the incident report out of tickets.',
      visibility: { type: 'role', value: 'Administrators' },
    });
  }
  // Bulk reads come back without comments for one item, so the per-item comment read is exercised.
  const blocker = others.find((o) => o.key === KEYS.blocker)!;
  const blockerComments = blocker.fields.comment!.comments!;
  delete blocker.fields.comment;

  const respond = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  });

  return {
    calls,
    requestJira: (async (path: Route, init?: { method?: string; body?: string }) => {
      const url = (path as unknown as { value: string }).value;
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url.split('?')[0]}`);
      if (url === '/rest/api/3/field') return respond(200, [{ id: 'customfield_10050', name: 'Acceptance criteria', custom: true }]);
      if (url.startsWith(`/rest/api/3/issue/${KEYS.story}?`)) {
        return options.missing ? respond(404, { errorMessages: ['Issue does not exist or you do not have permission to see it.'] }) : respond(200, story);
      }
      if (url === `/rest/api/3/issue/${KEYS.story}/remotelink`) return respond(200, [{ object: { url: DEMO_REFERENCE.url, title: DEMO_REFERENCE.title } }]);
      if (url.startsWith(`/rest/api/3/issue/${KEYS.story}/changelog`)) {
        const values = options.changelog ?? [];
        return respond(200, { total: values.length, values });
      }
      if (url === '/rest/api/3/serverInfo') return respond(200, { baseUrl: 'https://example.atlassian.net' });
      if (url === '/rest/api/3/issue/bulkfetch') {
        const keys: string[] = JSON.parse(init!.body!).issueIdsOrKeys;
        return respond(200, { issues: others.filter((o) => keys.includes(o.key)) });
      }
      if (url.startsWith(`/rest/api/3/issue/${KEYS.blocker}/comment`)) return respond(200, { comments: blockerComments });
      if (url === '/rest/api/3/permissions/check') {
        const ids: number[] = JSON.parse(init!.body!).projectPermissions[0].issues;
        const allowed = ids.filter((id) => (options.browsable ?? []).includes(String(id)));
        return respond(200, { projectPermissions: [{ permission: 'BROWSE_PROJECTS', issues: allowed }] });
      }
      return respond(404, { errorMessages: [`Unexpected request in test: ${method} ${url}`] });
    }) as unknown as Requester['requestJira'],
  };
}

describe('parseIssueKey', () => {
  it('finds the key in keys, branch names and URLs', () => {
    expect(parseIssueKey('DEMO-2')).toBe('DEMO-2');
    expect(parseIssueKey(' demo-2 ')).toBe('DEMO-2');
    expect(parseIssueKey('feature/DEMO-2-account-lockout')).toBe('DEMO-2');
    expect(parseIssueKey('https://x.atlassian.net/browse/CB-14?focusedCommentId=1')).toBe('CB-14');
  });

  it('refuses text without a key', () => {
    expect(() => parseIssueKey('the lockout story')).toThrow(/PROJ-123/);
    expect(() => parseIssueKey(42)).toThrow();
  });
});

describe('iso', () => {
  it('turns Jira times in any zone into comparable UTC strings', () => {
    expect(iso('2026-12-08T10:00:00.000+0530')).toBe('2026-12-08T04:30:00.000Z');
    expect(iso('2026-12-01T01:00:00.000-0800')).toBe('2026-12-01T09:00:00.000Z');
    expect(iso(undefined)).toBeUndefined();
  });
});

describe('loadContext', () => {
  it('reads the work item and everything linked, and assembles one context pack', async () => {
    const req = fakeJira();
    const pack = await loadContext(req, KEYS.story, { mode: 'user' });
    expect(pack.issue.key).toBe(KEYS.story);
    expect(pack.issue.url).toBe(`https://example.atlassian.net/browse/${KEYS.story}`);
    expect(pack.criteria).toHaveLength(5);
    expect(pack.decisions.map((d) => d.source.issueKey)).toEqual(expect.arrayContaining([KEYS.story, KEYS.spike]));
    expect(pack.linked.map((l) => l.key).sort()).toEqual([KEYS.epic, KEYS.spike, KEYS.bug, KEYS.blocker].sort());
    expect(pack.openBlockers.map((b) => b.key)).toEqual([KEYS.blocker]);
    expect(pack.references).toEqual([expect.objectContaining({ url: DEMO_REFERENCE.url })]);
    // The 30-minute decision is newer than the story text, so AC-1 is shown as amended.
    expect(pack.criteria[0].amendedBy?.amount).toBe('30 minutes');
    // Comments missing from the bulk read were fetched separately.
    expect(req.calls).toContain(`GET /rest/api/3/issue/${KEYS.blocker}/comment`);
    expect(req.calls).not.toContain('POST /rest/api/3/permissions/check');
  });

  it('dates the description by its last edit in the history', async () => {
    const pack = await loadContext(
      fakeJira({ changelog: [{ created: '2026-12-20T10:00:00.000+0000', items: [{ field: 'description', fieldId: 'description' }] }] }),
      KEYS.story,
      { mode: 'user' },
    );
    // Edited after both decisions, so the story text is the newest word and nothing is marked as replaced.
    expect(pack.criteria[0].amendedBy).toBeUndefined();
    expect(pack.conflicts.length).toBeGreaterThan(0);
  });

  it('as the app, shows only what the caller may browse and hides restricted comments', async () => {
    const story = demoIssue('story');
    const spike = demoIssue('spike');
    const epic = demoIssue('epic');
    const req = fakeJira({ browsable: [story.id, spike.id, epic.id], restrictedComment: true });
    const pack = await loadContext(req, KEYS.story, { mode: 'app', accountId: 'abc-123' });
    const bug = pack.linked.find((l) => l.key === KEYS.bug)!;
    expect(bug.readable).toBe(false);
    expect(bug.summary).toBe('');
    expect(JSON.stringify(pack)).not.toContain('incident report');
    expect(JSON.stringify(pack)).not.toContain(demoIssue('bug').summary);
  });

  it('as the app, refuses a work item the caller may not browse', async () => {
    await expect(loadContext(fakeJira({ browsable: [] }), KEYS.story, { mode: 'app', accountId: 'abc-123' })).rejects.toThrow(
      /do not have permission/,
    );
  });

  it('explains a missing work item', async () => {
    await expect(loadContext(fakeJira({ missing: true }), KEYS.story, { mode: 'user' })).rejects.toThrow(/does not exist, or you do not have permission/);
  });
});

describe('needsConsent', () => {
  it('recognises the error Forge throws when the user has not granted access', () => {
    expect(needsConsent(Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR' }))).toBe(true);
    expect(needsConsent(new Error('Jira refused the request (403).'))).toBe(false);
  });
});
