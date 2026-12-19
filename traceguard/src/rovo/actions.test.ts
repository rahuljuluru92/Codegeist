import api from '@forge/api';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemoIssues, finishDemoData } from '../demo/seed';
import { FakeJira } from '../jira/fakeJira';
import { createTest, getReleaseReadiness, getRequirementTrace } from './actions';

let jira: FakeJira;
beforeEach(async () => {
  jira = new FakeJira();
  await createDemoIssues(jira.req, 'CGM');
  await finishDemoData(jira.req, 'CGM', 'reviewer');
  vi.spyOn(api, 'asUser').mockReturnValue(jira.req);
});

const keyOf = (summary: string) => [...jira.issues.values()].find((i) => i.fields.summary!.startsWith(summary))!.key;

describe('what the Rovo agent is told', () => {
  it('a new test has not been run', async () => {
    const issueKey = keyOf('Escalate an unacknowledged');
    const res = await createTest({ issueKey, testSummary: 'Verify escalation' });
    expect(res).toMatchObject({ testKey: 'CGM-31', testResult: 'not_run', remainingGaps: [{ issue: issueKey, code: 'TEST_NOT_RUN' }] });
    expect(res).toHaveProperty('nextStep');
  });

  it('a test that already exists keeps its real result', async () => {
    const res = await createTest({ issueKey: keyOf('Export a 90-day'), testSummary: 'Verify 90-day PDF export content and formatting' });
    expect(res).toMatchObject({ testKey: keyOf('Verify 90-day'), testResult: 'passed', remainingGaps: [] });
    expect(res).not.toHaveProperty('nextStep');
  });

  it('why something cannot be done, instead of failing', async () => {
    jira.add('CGM-31', { labels: ['backend'] });
    expect(await createTest({ issueKey: 'CGM-31', testSummary: 'Verify it' })).toEqual({ error: expect.stringContaining('not marked as a requirement') });
    expect(await getRequirementTrace({ issueKey: 'CGM-31' })).toEqual({ error: expect.stringContaining('not tracked by TraceGuard') });
    expect(await getReleaseReadiness({ projectKey: 'not a key' })).toEqual({ error: expect.stringContaining('not a valid Jira project key') });
  });

  it('the issue or project the user is looking at, when they name none', async () => {
    const issueKey = keyOf('Export a 90-day');
    expect(await getRequirementTrace({ context: { jira: { issueKey } } })).toMatchObject({ key: issueKey });
    expect(await getReleaseReadiness({ context: { jira: { projectKey: 'CGM' } } })).toMatchObject({ verdict: 'BLOCKED', traceabilityPercent: 50 });
  });
});
