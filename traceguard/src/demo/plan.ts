import { APPROVAL_PROPERTY, type JiraIssue } from '../engine/fromJira';
import { DEMO_ITEMS, demoLinks, type DemoItem } from './dataset';

/** The work still needed to turn freshly created demo issues into the full demo release. */
export interface DemoFinishPlan {
  /** [outward issue key, inward issue key] pairs that are not linked yet. */
  links: Array<[string, string]>;
  /** Executed tests that are not in a Done status yet. */
  transitions: string[];
  /** Requirements whose demo approval has not been written yet. */
  approvals: Array<{ issueKey: string; item: DemoItem }>;
  /** Demo item ids with no matching issue (for example, someone deleted it). */
  missing: string[];
}

/**
 * Compares the demo dataset with what is in Jira and lists only what is left to do.
 * Because it reads the current state, running the finish step again never duplicates work.
 * Demo issues are matched by summary, which is unique within the dataset.
 */
export function planDemoFinish(issues: JiraIssue[], items: DemoItem[] = DEMO_ITEMS): DemoFinishPlan {
  const bySummary = new Map(issues.map((issue) => [issue.fields.summary ?? '', issue]));
  const issueOf = new Map<string, JiraIssue>();
  const missing: string[] = [];
  for (const item of items) {
    const issue = bySummary.get(item.summary);
    if (issue) issueOf.set(item.id, issue);
    else missing.push(item.id);
  }

  const isLinked = (a: JiraIssue, b: JiraIssue) =>
    (a.fields.issuelinks ?? []).some((l) => l.inwardIssue?.key === b.key || l.outwardIssue?.key === b.key);

  const links: Array<[string, string]> = [];
  for (const [from, to] of demoLinks(items)) {
    const a = issueOf.get(from);
    const b = issueOf.get(to);
    if (a && b && !isLinked(a, b)) links.push([a.key, b.key]);
  }

  const transitions: string[] = [];
  for (const item of items) {
    if (item.role !== 'test' || (item.testResult !== 'passed' && item.testResult !== 'failed')) continue;
    const issue = issueOf.get(item.id);
    if (issue && issue.fields.status?.statusCategory?.key !== 'done') transitions.push(issue.key);
  }

  const approvals: DemoFinishPlan['approvals'] = [];
  for (const item of items) {
    if (item.role !== 'requirement' || !item.approval) continue;
    const issue = issueOf.get(item.id);
    if (issue && issue.properties?.[APPROVAL_PROPERTY] === undefined) approvals.push({ issueKey: issue.key, item });
  }

  return { links, transitions, approvals, missing };
}
