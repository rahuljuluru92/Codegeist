import { describe, expect, it } from 'vitest';
import { APPROVAL_PROPERTY, type JiraIssue } from '../engine/fromJira';
import { DEMO_ITEMS, demoLinks } from './dataset';
import { planDemoFinish } from './plan';

const keyOf = new Map(DEMO_ITEMS.map((item, i) => [item.id, `CGM-${i + 1}`]));
const executedTests = DEMO_ITEMS.filter((i) => i.role === 'test' && (i.testResult === 'passed' || i.testResult === 'failed'));
const approvedReqs = DEMO_ITEMS.filter((i) => i.role === 'requirement' && i.approval);

/** Demo issues as Jira returns them right after createDemoIssues: no links, not done, no approvals. */
function freshIssues(): JiraIssue[] {
  return DEMO_ITEMS.map((item) => ({
    key: keyOf.get(item.id)!,
    fields: { summary: item.summary, status: { statusCategory: { key: 'new' } }, issuelinks: [] },
  }));
}

function link(issues: JiraIssue[], fromId: string, toId: string) {
  const from = issues.find((i) => i.key === keyOf.get(fromId))!;
  const to = issues.find((i) => i.key === keyOf.get(toId))!;
  from.fields.issuelinks!.push({ inwardIssue: { key: to.key } });
  to.fields.issuelinks!.push({ outwardIssue: { key: from.key } });
}

/** Demo issues after finishDemoData has done everything. */
function finishedIssues(): JiraIssue[] {
  const issues = freshIssues();
  for (const [a, b] of demoLinks()) link(issues, a, b);
  for (const item of executedTests) issues.find((i) => i.key === keyOf.get(item.id))!.fields.status = { statusCategory: { key: 'done' } };
  for (const item of approvedReqs) issues.find((i) => i.key === keyOf.get(item.id))!.properties = { [APPROVAL_PROPERTY]: {} };
  return issues;
}

describe('planDemoFinish', () => {
  it('relies on demo summaries being unique', () => {
    expect(new Set(DEMO_ITEMS.map((i) => i.summary)).size).toBe(DEMO_ITEMS.length);
  });

  it('plans every link, test result and approval for freshly created issues', () => {
    const plan = planDemoFinish(freshIssues());
    expect(plan.links).toHaveLength(demoLinks().length);
    expect(plan.transitions).toHaveLength(executedTests.length);
    expect(plan.approvals).toHaveLength(approvedReqs.length);
    expect(plan.missing).toEqual([]);
    // Links use the Jira keys, not the dataset ids.
    const [from, to] = demoLinks()[0];
    expect(plan.links[0]).toEqual([keyOf.get(from), keyOf.get(to)]);
  });

  it('plans nothing once the demo is complete, so running it again is harmless', () => {
    const plan = planDemoFinish(finishedIssues());
    expect(plan).toEqual({ links: [], transitions: [], approvals: [], missing: [] });
  });

  it('plans only the links that are still missing', () => {
    const issues = freshIssues();
    const pairs = demoLinks();
    for (const [a, b] of pairs.slice(0, 10)) link(issues, a, b);
    const plan = planDemoFinish(issues);
    expect(plan.links).toEqual(pairs.slice(10).map(([a, b]) => [keyOf.get(a), keyOf.get(b)]));
  });

  it('reports deleted demo issues and skips their links', () => {
    const removed = demoLinks()[0][0];
    const issues = freshIssues().filter((i) => i.key !== keyOf.get(removed));
    const plan = planDemoFinish(issues);
    expect(plan.missing).toEqual([removed]);
    expect(plan.links.some(([a, b]) => a === keyOf.get(removed) || b === keyOf.get(removed))).toBe(false);
  });
});
