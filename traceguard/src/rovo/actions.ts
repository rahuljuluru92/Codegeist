import api from '@forge/api';
import { adfToText } from '../engine/fromJira';
import type { ReadinessReport } from '../engine/types';
import { assertIssueKey, assertProjectKey, buildReport, readIssueTrace } from '../jira/client';
import { createVerificationTest } from '../jira/evidence';

const MAX_GAPS = 30;
/** Enough of the requirement text for the agent to write a test, without flooding its context. */
const MAX_DESCRIPTION = 3000;
const NOTE = 'TraceGuard finds missing evidence. It does not certify regulatory compliance.';

interface ActionPayload {
  projectKey?: string;
  version?: string;
  issueKey?: string;
  testSummary?: string;
  testSteps?: string;
  context?: { jira?: { projectKey?: string; issueKey?: string } };
}

/** A compact, citation-friendly view of a report for the agent. */
function summarise(report: ReadinessReport) {
  return {
    release: report.version ?? 'all requirements in the project',
    verdict: report.verdict,
    traceabilityPercent: report.traceabilityPct,
    counts: report.counts,
    gaps: report.gaps.slice(0, MAX_GAPS).map((g) => ({ severity: g.severity, issue: g.issueKey, code: g.code, detail: g.message })),
    moreGapsNotShown: Math.max(0, report.gaps.length - MAX_GAPS),
    fullyTracedRequirements: report.requirements.filter((r) => r.gaps.length === 0).map((r) => r.key),
    note: NOTE,
  };
}

/** The issue the user named, or else the one they are looking at. */
function issueKeyFrom(payload: ActionPayload): string {
  return assertIssueKey(payload.issueKey?.trim() || payload.context?.jira?.issueKey);
}

export async function getReleaseReadiness(payload: ActionPayload) {
  try {
    const projectKey = assertProjectKey((payload.projectKey ?? payload.context?.jira?.projectKey ?? '').trim().toUpperCase());
    const version = payload.version?.trim() || null;
    return summarise(await buildReport(api.asUser(), projectKey, version));
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function getRequirementTrace(payload: ActionPayload) {
  try {
    const { issue, trace } = await readIssueTrace(api.asUser(), issueKeyFrom(payload));
    if (!trace) {
      return {
        error: `${issue.key} is not tracked by TraceGuard. Someone can mark it as a requirement, test or risk control in the TraceGuard panel on the issue.`,
      };
    }
    return {
      ...trace,
      description: adfToText(issue.fields.description).trim().slice(0, MAX_DESCRIPTION),
      note: `A single issue has no verdict or traceability percentage; only a release does. ${NOTE}`,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function createTest(payload: ActionPayload) {
  try {
    const { key, alreadyExisted, warnings, trace } = await createVerificationTest(api.asUser(), {
      issueKey: issueKeyFrom(payload),
      summary: payload.testSummary ?? '',
      steps: payload.testSteps,
    });
    const testResult = trace.tests.find((t) => t.key === key)?.result ?? 'not_run';
    return {
      result: alreadyExisted
        ? `No new test was created: ${key} already has this summary and is linked to ${trace.key}.`
        : `Created test ${key} and linked it to ${trace.key}.`,
      testKey: key,
      testResult,
      warnings,
      remainingGaps: trace.gaps.map((g) => ({ severity: g.severity, issue: g.issueKey, code: g.code, detail: g.message })),
      ...(testResult === 'not_run'
        ? { nextStep: `Run ${key}, then move it to a Done status if it passes, or mark it as failed in its TraceGuard panel.` }
        : {}),
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
