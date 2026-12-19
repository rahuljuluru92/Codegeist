import { beforeEach, describe, expect, it } from 'vitest';
import { buildReport } from '../jira/client';
import { FakeJira } from '../jira/fakeJira';
import { DEMO_ITEMS, DEMO_VERSION } from './dataset';
import { createDemoIssues, finishDemoData } from './seed';

let jira: FakeJira;
beforeEach(() => {
  jira = new FakeJira();
});

const load = async () => ({
  created: await createDemoIssues(jira.req, 'CGM'),
  finished: await finishDemoData(jira.req, 'CGM', 'reviewer'),
});

describe('loading the demo data', () => {
  it('produces the release the README describes', async () => {
    const { created, finished } = await load();
    expect(created).toMatchObject({ alreadyLoaded: false, created: DEMO_ITEMS.length, version: DEMO_VERSION, warnings: [] });
    expect(finished).toMatchObject({ remaining: 0, warnings: [] });

    const report = await buildReport(jira.req, 'CGM', DEMO_VERSION);
    expect(report).toMatchObject({ verdict: 'BLOCKED', traceabilityPct: 50 });
    // One of every gap, and a second unverified risk control.
    expect(report.gaps.map((g) => g.code).sort()).toEqual([
      'NO_APPROVAL',
      'NO_RISK_CONTROL',
      'NO_TEST',
      'ORPHAN_TEST',
      'RISK_CONTROL_UNVERIFIED',
      'RISK_CONTROL_UNVERIFIED',
      'STALE_APPROVAL',
      'TEST_FAILED',
      'TEST_NOT_RUN',
      'UNCLASSIFIED',
    ]);
  });

  it('changes nothing when it is loaded again', async () => {
    await load();
    jira.writes = [];
    const { created, finished } = await load();
    expect(created).toMatchObject({ alreadyLoaded: true, created: 0 });
    expect(finished).toMatchObject({ links: 0, transitioned: 0, approved: 0, remaining: 0 });
    expect(jira.writes).toEqual([]);
  });

  it('finishes on a later call when it runs out of time', async () => {
    await createDemoIssues(jira.req, 'CGM');
    const first = await finishDemoData(jira.req, 'CGM', 'reviewer', [], 0);
    expect(first).toMatchObject({ links: 0, transitioned: 0, approved: 0 });
    const second = await finishDemoData(jira.req, 'CGM', 'reviewer');
    expect(second.links + second.transitioned + second.approved).toBe(first.remaining);
    expect(second.remaining).toBe(0);
  });
});
