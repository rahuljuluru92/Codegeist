import { route } from '@forge/api';
import { toAdf } from '../core/adf';
import { assertProjectKey, jira, mapLimit, type Requester } from '../jira/client';
import { DEMO_ITEMS, DEMO_LABEL, DEMO_LINKS, DEMO_REFERENCE, type DemoItem, type DemoRole } from './dataset';

/*
 * "Load demo data": creates the five linked work items of the demo scenario in one space. Everything fits in one
 * call (about a dozen Jira requests, most of them in parallel), well inside Forge's 25-second limit.
 */

export interface DemoResult {
  alreadyLoaded: boolean;
  /** The story to point the coding agent at. */
  storyKey: string | null;
  keys: Partial<Record<DemoRole, string>>;
  warnings: string[];
}

interface IssueType {
  id: string;
  name: string;
  subtask?: boolean;
  hierarchyLevel?: number;
}

interface Project {
  id: string;
  key: string;
  issueTypes?: IssueType[];
}

/** The first of the item's preferred types the space has; else any standard type (or an epic-level type for epics). */
export function pickType(types: IssueType[], item: DemoItem): IssueType | undefined {
  const usable = types.filter((t) => !t.subtask);
  const wantedLevel = item.role === 'epic' ? 1 : 0;
  for (const name of item.types) {
    const t = usable.find((u) => u.name.toLowerCase() === name.toLowerCase());
    if (t) return t;
  }
  return usable.find((t) => (t.hierarchyLevel ?? 0) === wantedLevel) ?? (item.role === 'epic' ? undefined : usable[0]);
}

interface Created {
  id: string;
  key: string;
}

async function findExisting(req: Requester, projectKey: string): Promise<Array<{ key: string; fields: { summary?: string } }>> {
  const res = await jira<{ issues?: Array<{ key: string; fields: { summary?: string } }> }>(req, route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: { jql: `project = "${projectKey}" AND labels = "${DEMO_LABEL}" ORDER BY created ASC`, fields: ['summary'], maxResults: 10 },
  });
  return res.issues ?? [];
}

function fieldsFor(item: DemoItem, projectId: string, type: IssueType, parentId?: string) {
  return {
    project: { id: projectId },
    issuetype: { id: type.id },
    summary: item.summary,
    description: toAdf(item.description),
    labels: [DEMO_LABEL],
    ...(parentId ? { parent: { id: parentId } } : {}),
  };
}

/** The story's link to another item, created so that it reads the right way round from the story. */
async function linkFromStory(req: Requester, storyKey: string, otherKey: string, type: string, storyIs: 'outward' | 'inward'): Promise<void> {
  const [outward, inward] = storyIs === 'outward' ? [storyKey, otherKey] : [otherKey, storyKey];
  await jira(req, route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: { type: { name: type }, outwardIssue: { key: outward }, inwardIssue: { key: inward } },
  });
}

/**
 * Jira's API names link ends in a way that is easy to get backwards, so the direction of non-symmetric links is read
 * back from the story and fixed if needed.
 */
async function fixLinkDirections(req: Requester, storyKey: string, keys: Partial<Record<DemoRole, string>>, warnings: string[]): Promise<void> {
  type Link = { id: string; type: { name: string; inward: string; outward: string }; inwardIssue?: { key: string }; outwardIssue?: { key: string } };
  const story = await jira<{ fields: { issuelinks?: Link[] } }>(req, route`/rest/api/3/issue/${storyKey}?fields=issuelinks`);
  for (const wanted of DEMO_LINKS) {
    const otherKey = keys[wanted.other];
    if (!otherKey || wanted.type === 'Relates') continue;
    const link = (story.fields.issuelinks ?? []).find((l) => l.type.name === wanted.type && (l.inwardIssue?.key === otherKey || l.outwardIssue?.key === otherKey));
    if (!link) continue;
    // From the story's side, an outwardIssue means the story is the outward end ("blocks").
    const storyIsNow = link.outwardIssue?.key === otherKey ? 'outward' : 'inward';
    if (storyIsNow === wanted.storyIs) continue;
    await jira(req, route`/rest/api/3/issueLink/${link.id}`, { method: 'DELETE' });
    const [outward, inward] = wanted.storyIs === 'outward' ? [otherKey, storyKey] : [storyKey, otherKey];
    await jira(req, route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: { type: { name: wanted.type }, outwardIssue: { key: outward }, inwardIssue: { key: inward } },
    }).catch((e: Error) => warnings.push(`Could not fix the direction of the "${wanted.type}" link (${e.message}).`));
  }
}

async function moveToDone(req: Requester, key: string): Promise<boolean> {
  const { transitions } = await jira<{ transitions: Array<{ id: string; to?: { statusCategory?: { key?: string } } }> }>(
    req,
    route`/rest/api/3/issue/${key}/transitions`,
  );
  const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
  if (!done) return false;
  await jira(req, route`/rest/api/3/issue/${key}/transitions`, { method: 'POST', body: { transition: { id: done.id } } });
  return true;
}

export async function loadDemoData(req: Requester, projectKey: string): Promise<DemoResult> {
  const key = assertProjectKey(projectKey);
  const warnings: string[] = [];
  const story = DEMO_ITEMS.find((i) => i.role === 'story')!;

  const existing = await findExisting(req, key);
  if (existing.length > 0) {
    const found = existing.find((e) => e.fields.summary === story.summary);
    return { alreadyLoaded: true, storyKey: found?.key ?? existing[0].key, keys: {}, warnings };
  }

  const project = await jira<Project>(req, route`/rest/api/3/project/${key}?expand=issueTypes`);
  const types = project.issueTypes ?? [];
  const keys: Partial<Record<DemoRole, string>> = {};

  // The epic first, so the story can be created under it.
  const epicItem = DEMO_ITEMS.find((i) => i.role === 'epic')!;
  const epicType = pickType(types, epicItem);
  let epic: Created | undefined;
  if (epicType) {
    epic = await jira<Created>(req, route`/rest/api/3/issue`, { method: 'POST', body: { fields: fieldsFor(epicItem, project.id, epicType) } });
    keys.epic = epic.key;
  } else {
    warnings.push('This space has no epic work type, so the demo epic and its requirements were left out.');
  }

  const rest = DEMO_ITEMS.filter((i) => i.role !== 'epic');
  const typed = rest.map((item) => ({ item, type: pickType(types, item) }));
  const missingType = typed.find((t) => !t.type);
  if (missingType) throw new Error(`Space ${key} has no work type ContextBridge can use for "${missingType.item.summary}".`);

  const bulk = (withParent: boolean) =>
    jira<{ issues: Created[]; errors: Array<{ elementErrors?: { errors?: Record<string, string>; errorMessages?: string[] } }> }>(
      req,
      route`/rest/api/3/issue/bulk`,
      {
        method: 'POST',
        body: {
          issueUpdates: typed.map(({ item, type }) => ({
            fields: fieldsFor(item, project.id, type!, withParent && item.role === 'story' ? epic?.id : undefined),
          })),
        },
      },
    );
  let created = await bulk(true);
  if (created.issues.length < rest.length && epic) {
    warnings.push('The story could not be put under the demo epic in this space, so it was created without a parent.');
    created = await bulk(false);
  }
  if (created.issues.length < rest.length) {
    const why = created.errors
      .slice(0, 2)
      .map((e) => JSON.stringify(e.elementErrors?.errors ?? e.elementErrors?.errorMessages ?? e))
      .join('; ');
    throw new Error(`Jira created ${created.issues.length} of ${rest.length} demo work items. ${why}`);
  }
  // Jira returns created issues in request order.
  rest.forEach((item, i) => (keys[item.role] = created.issues[i].key));
  const storyKey = keys.story!;

  const spare = (what: string) => (e: Error) => {
    warnings.push(`Could not ${what} (${e.message}).`);
  };
  await Promise.all([
    // Links, then a read-back to make sure "is blocked by" points the right way.
    (async () => {
      await mapLimit(DEMO_LINKS, 3, (l) => linkFromStory(req, storyKey, keys[l.other]!, l.type, l.storyIs).catch(spare(`create the "${l.type}" link`)));
      await fixLinkDirections(req, storyKey, keys, warnings).catch(spare('check link directions'));
    })(),
    // Comments in order: the later decision must be the newer one.
    (async () => {
      for (const item of DEMO_ITEMS) {
        for (const comment of item.comments) {
          await jira(req, route`/rest/api/3/issue/${keys[item.role]!}/comment`, { method: 'POST', body: { body: toAdf(comment) } }).catch(
            spare(`add a comment to ${keys[item.role]}`),
          );
        }
      }
    })(),
    jira(req, route`/rest/api/3/issue/${storyKey}/remotelink`, {
      method: 'POST',
      body: { object: { url: DEMO_REFERENCE.url, title: DEMO_REFERENCE.title } },
    }).catch(spare('add the web link')),
    ...DEMO_ITEMS.filter((i) => i.done && keys[i.role]).map((i) =>
      moveToDone(req, keys[i.role]!)
        .then((ok) => {
          if (!ok) warnings.push(`${keys[i.role]} could not be moved to a done status.`);
        })
        .catch(spare(`move ${keys[i.role]} to done`)),
    ),
  ]);

  return { alreadyLoaded: false, storyKey, keys, warnings };
}
