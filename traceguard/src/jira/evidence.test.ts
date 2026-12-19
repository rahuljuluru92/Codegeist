import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_ITEMS } from '../demo/dataset';
import { createDemoIssues, finishDemoData } from '../demo/seed';
import { APPROVAL_PROPERTY, LABELS, adfToText, labelEdits, symmetriseLinks, toArtifact } from '../engine/fromJira';
import { evaluate } from '../engine/rules';
import type { Approval, Artifact } from '../engine/types';
import { statusOf } from '../resolvers/issueStatus';
import { readIssueTrace } from './client';
import { approveRequirement, classifyIssue, createVerificationTest, parseClassification } from './evidence';
import { FakeJira } from './fakeJira';

/** A Jira project holding the demo release. Keys run CGM-1 to CGM-30 in dataset order. */
async function demoJira(): Promise<FakeJira> {
  const jira = new FakeJira();
  await createDemoIssues(jira.req, 'CGM');
  await finishDemoData(jira.req, 'CGM', 'demo');
  jira.writes = [];
  return jira;
}

const keyOfDemo = (id: string) => `CGM-${DEMO_ITEMS.findIndex((item) => item.id === id) + 1}`;

let jira: FakeJira;
beforeEach(async () => {
  jira = await demoJira();
});

describe('readIssueTrace', () => {
  it('finds the same gaps as the full release report, for every demo issue', async () => {
    const all = symmetriseLinks([...jira.issues.values()].map(toArtifact).filter((a): a is Artifact => a !== null));
    const report = evaluate(all);
    expect(report.gaps.length).toBe(10);
    for (const key of jira.issues.keys()) {
      const { trace } = await readIssueTrace(jira.req, key);
      expect(trace!.gaps, key).toEqual(report.gaps.filter((g) => g.issueKey === key));
      const inReport = report.requirements.find((r) => r.key === key);
      if (inReport) {
        expect(trace).toMatchObject({ tests: inReport.tests, riskControls: inReport.riskControls, approval: inReport.approval });
      }
    }
  });

  it('includes the gaps of risk controls linked to a requirement', async () => {
    const { trace } = await readIssueTrace(jira.req, keyOfDemo('R3'));
    expect(trace!.relatedGaps.map((g) => [g.issueKey, g.code])).toEqual([[keyOfDemo('RC3'), 'RISK_CONTROL_UNVERIFIED']]);
  });

  it('ignores links to other projects, like the release report', async () => {
    jira.add('CGM-31', { labels: [LABELS.requirement] });
    jira.add('OTHER-1', { labels: [LABELS.test], status: { statusCategory: { key: 'done' } } });
    jira.link('CGM-31', 'OTHER-1');
    const { trace } = await readIssueTrace(jira.req, 'CGM-31');
    expect(trace!.tests).toEqual([]);
  });

  it('has no trace for an issue TraceGuard does not track', async () => {
    jira.add('CGM-31', { labels: ['backend'] });
    expect((await readIssueTrace(jira.req, 'CGM-31')).trace).toBeNull();
  });

  it("passes on Jira's own message when the issue cannot be read", async () => {
    await expect(readIssueTrace(jira.req, 'CGM-999')).rejects.toThrow('you do not have permission to see it');
  });
});

describe('classifying an issue', () => {
  it('adds only what is missing and never touches other labels', () => {
    expect(labelEdits(['backend'], { role: 'requirement', safetyClass: 'B' })).toEqual([{ add: 'tg-requirement' }, { add: 'tg-class-b' }]);
    expect(labelEdits(['tg-requirement', 'tg-class-b'], { role: 'requirement', safetyClass: 'B' })).toEqual([]);
    expect(labelEdits(['tg-requirement', 'tg-class-a', 'backend'], { role: 'requirement', safetyClass: 'C' })).toEqual([
      { add: 'tg-class-c' },
      { remove: 'tg-class-a' },
    ]);
  });

  it('drops labels that do not apply to the new role', () => {
    expect(labelEdits(['tg-requirement', 'tg-class-c'], { role: 'test', safetyClass: 'C', testFailed: true })).toEqual([
      { add: 'tg-test' },
      { add: 'tg-test-failed' },
      { remove: 'tg-requirement' },
      { remove: 'tg-class-c' },
    ]);
    expect(labelEdits(['tg-test', 'tg-test-failed', 'tg-demo', 'backend'], { role: null })).toEqual([
      { remove: 'tg-test' },
      { remove: 'tg-test-failed' },
    ]);
  });

  it('turns an ordinary issue into a traced requirement', async () => {
    jira.add('CGM-31', { labels: ['backend'] });
    await classifyIssue(jira.req, 'CGM-31', { role: 'requirement', safetyClass: 'A' });
    const { trace } = await readIssueTrace(jira.req, 'CGM-31');
    expect(trace).toMatchObject({ role: 'requirement', safetyClass: 'A', classified: true });
    expect(trace!.gaps.map((g) => g.code)).toEqual(['NO_TEST', 'NO_APPROVAL']);
    expect(jira.issues.get('CGM-31')!.fields.labels).toContain('backend');
  });

  it('does not write when nothing changes', async () => {
    await classifyIssue(jira.req, keyOfDemo('R1'), { role: 'requirement', safetyClass: 'C' });
    expect(jira.writes).toEqual([]);
  });

  it('rejects choices the panel does not offer', () => {
    expect(() => parseClassification(undefined)).toThrow();
    expect(() => parseClassification({ role: 'admin' })).toThrow();
    expect(() => parseClassification({ role: 'requirement', safetyClass: 'D' })).toThrow();
    expect(parseClassification({ role: null })).toEqual({ role: null, safetyClass: undefined, testFailed: false });
  });
});

describe('approving', () => {
  it('goes stale when the safety class changes, and older approvals without a class stay valid', async () => {
    const key = keyOfDemo('R1');
    const approval = async () => (await readIssueTrace(jira.req, key)).trace!.approval;
    delete (jira.issues.get(key)!.properties![APPROVAL_PROPERTY] as Approval).safetyClass;
    await classifyIssue(jira.req, key, { role: 'requirement', safetyClass: 'A' });
    expect(await approval()).toBe('approved');

    await approveRequirement(jira.req, key, 'reviewer');
    expect(await approval()).toBe('approved');
    await classifyIssue(jira.req, key, { role: 'requirement', safetyClass: 'B' });
    expect(await approval()).toBe('stale');
    await approveRequirement(jira.req, key, 'reviewer');
    expect(await approval()).toBe('approved');
  });

  it("returns the issue's id, so the dashboard can reload the report without waiting for Jira's search index", async () => {
    expect(await approveRequirement(jira.req, keyOfDemo('R9'), 'reviewer')).toMatchObject({ issueId: keyOfDemo('R9').split('-')[1] });
  });

  it('only approves requirements', async () => {
    await expect(approveRequirement(jira.req, keyOfDemo('T1'), 'reviewer')).rejects.toThrow('not marked as a TraceGuard requirement');
    expect(jira.writes).toEqual([]);
  });
});

describe('createVerificationTest', () => {
  const untested = () => keyOfDemo('R3');
  const newTest = (issueKey = untested()) => ({
    issueKey,
    summary: 'Verify escalation to the emergency contact after 15 minutes',
    steps: '1. Trigger an urgent low alert.\n2. Do not acknowledge it.\n\nExpected: the contact is notified at 15 minutes.',
  });

  it('creates a linked test in the same project and release', async () => {
    expect((await readIssueTrace(jira.req, untested())).trace!.gaps[0].code).toBe('NO_TEST');
    const res = await createVerificationTest(jira.req, newTest());

    expect(res).toMatchObject({ key: 'CGM-31', alreadyExisted: false, warnings: [] });
    expect(jira.created[0]).toMatchObject({ project: { id: '1' }, issuetype: { id: 'task' }, labels: ['tg-test'], fixVersions: [{ id: jira.versions[0].id }] });
    expect(adfToText(jira.created[0].description).trim().split('\n')).toHaveLength(3);
    expect(res.trace.tests).toEqual([{ key: 'CGM-31', summary: newTest().summary, result: 'not_run' }]);
    expect(res.trace.gaps.map((g) => g.code)).toEqual(['TEST_NOT_RUN']);
  });

  it('can verify a risk control too', async () => {
    const res = await createVerificationTest(jira.req, newTest(keyOfDemo('RC3')));
    expect(res.trace).toMatchObject({ role: 'risk_control', tests: [{ key: 'CGM-31' }] });
  });

  it('does not create the same test twice', async () => {
    await createVerificationTest(jira.req, newTest());
    const again = await createVerificationTest(jira.req, { ...newTest(), summary: `  ${newTest().summary.toUpperCase()}  ` });
    expect(again).toMatchObject({ key: 'CGM-31', alreadyExisted: true });
    expect(jira.created).toHaveLength(1);
  });

  it("uses the project's own test issue type when there is one", async () => {
    jira.issueTypes.push({ id: 'test', name: 'Test', subtask: false, hierarchyLevel: 0 });
    await createVerificationTest(jira.req, newTest());
    expect(jira.created[0].issuetype).toEqual({ id: 'test' });
  });

  it('still creates the test when the project refuses a release on new issues', async () => {
    jira.refuse = (method, path, body) =>
      method === 'POST' && path === '/issue' && body.fields.fixVersions
        ? { status: 400, body: { errorMessages: [], errors: { fixVersions: "Field 'fixVersions' cannot be set." } } }
        : undefined;
    const res = await createVerificationTest(jira.req, newTest());
    expect(res.key).toBe('CGM-31');
    expect(res.warnings[0]).toContain('not assigned to the release');
    expect(res.trace.tests).toHaveLength(1);
  });

  it('reports any other refusal in plain words and creates nothing', async () => {
    jira.refuse = (method, path) =>
      method === 'POST' && path === '/issue'
        ? { status: 400, body: { errorMessages: [], errors: { components: 'Component is required.' } } }
        : undefined;
    await expect(createVerificationTest(jira.req, newTest())).rejects.toThrow('components: Component is required.');
    expect(jira.created).toEqual([]);
  });

  it('names the new test when linking it fails, so it is not lost', async () => {
    jira.refuse = (_method, path) =>
      path === '/issueLink' ? { status: 401, body: { errorMessages: ['No Link Issue Permission'], errors: {} } } : undefined;
    await expect(createVerificationTest(jira.req, newTest())).rejects.toThrow(/Created test CGM-31, but could not link it to CGM-3.*No Link Issue Permission/);
  });

  it('refuses when there is nothing to verify', async () => {
    jira.add('CGM-31', { labels: ['backend'] });
    await expect(createVerificationTest(jira.req, newTest(keyOfDemo('T1')))).rejects.toThrow('not marked as a requirement or risk control');
    await expect(createVerificationTest(jira.req, newTest('CGM-31'))).rejects.toThrow('not marked as a requirement or risk control');
    await expect(createVerificationTest(jira.req, { ...newTest(), summary: ' \n ' })).rejects.toThrow('needs a summary');
    expect(jira.writes).toEqual([]);
  });

  it('keeps the summary to one line within the Jira limit', async () => {
    await createVerificationTest(jira.req, { issueKey: untested(), summary: `Verify\nthis ${'x'.repeat(300)}` });
    expect(jira.created[0].summary).toHaveLength(255);
    expect(jira.created[0].summary).toMatch(/^Verify this x/);
    expect(jira.created[0]).not.toHaveProperty('description');
  });
});

describe('issue status lozenge', () => {
  const status = async (id: string) => statusOf((await readIssueTrace(jira.req, keyOfDemo(id))).trace);

  it('summarises each kind of issue', async () => {
    expect(await status('R1')).toEqual({ label: 'Traced', type: 'success' });
    expect(await status('R3')).toEqual({ label: '1 gap', type: 'removed' });
    expect(await status('RC3')).toEqual({ label: '1 gap', type: 'moved' });
    expect(await status('T1')).toEqual({ label: 'Passed', type: 'success' });
    expect(await status('T3')).toEqual({ label: 'Failed', type: 'removed' });
    expect(await status('T13')).toEqual({ label: '1 gap', type: 'default' });
    expect(statusOf(null)).toBeNull();
  });
});
