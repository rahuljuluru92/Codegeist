import api from '@forge/api';
import type { IssueTrace, Severity, TestResult } from '../engine/types';
import { assertIssueKey, readIssueTrace } from '../jira/client';

/** The lozenge Jira shows next to "TraceGuard" on an issue, visible even while the panel is collapsed. */
export interface StatusLozenge {
  label: string;
  type: 'default' | 'inprogress' | 'moved' | 'new' | 'removed' | 'success';
}

const GAP_TYPE: Record<Severity, StatusLozenge['type']> = { critical: 'removed', major: 'moved', minor: 'default' };
const TEST_STATUS: Record<TestResult, StatusLozenge> = {
  passed: { label: 'Passed', type: 'success' },
  failed: { label: 'Failed', type: 'removed' },
  not_run: { label: 'Not run', type: 'default' },
};

/** Summarises a trace in a word or two. Issues TraceGuard does not track get no lozenge. */
export function statusOf(trace: IssueTrace | null): StatusLozenge | null {
  if (!trace) return null;
  // Gaps are sorted, so the first one is the most severe.
  if (trace.gaps.length > 0) {
    return { label: trace.gaps.length === 1 ? '1 gap' : `${trace.gaps.length} gaps`, type: GAP_TYPE[trace.gaps[0].severity] };
  }
  if (trace.role === 'test') return TEST_STATUS[trace.testResult ?? 'not_run'];
  return { label: 'Traced', type: 'success' };
}

/** Jira calls this whenever it shows an issue with the panel collapsed. It must never break the issue view. */
export async function getIssueStatus(payload: { extension?: { issue?: { key?: string } } }) {
  try {
    const { trace } = await readIssueTrace(api.asUser(), assertIssueKey(payload.extension?.issue?.key));
    const value = statusOf(trace);
    return value ? { status: { type: 'lozenge', value } } : {};
  } catch (e) {
    console.error('Could not work out the TraceGuard status', e);
    return {};
  }
}
