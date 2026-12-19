import React from 'react';
import { Link } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { Severity, TestResult } from '../engine/types';
import type { Result } from '../shared/constants';

/** Used by both the project page and the issue panel. */

export type LozengeAppearance = 'default' | 'success' | 'removed' | 'moved' | 'inprogress' | 'new';

export const SEVERITY: Record<Severity, LozengeAppearance> = { critical: 'removed', major: 'moved', minor: 'default' };
export const TEST_RESULT: Record<TestResult, { label: string; appearance: LozengeAppearance }> = {
  passed: { label: 'passed', appearance: 'success' },
  failed: { label: 'failed', appearance: 'removed' },
  not_run: { label: 'not run', appearance: 'default' },
};

export async function call<T>(key: string, payload?: Record<string, unknown>): Promise<T> {
  // Without invoke metadata, the bridge resolves to the resolver's return value as-is.
  const res = (await invoke<Result<T>>(key, payload)) as Result<T>;
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export const IssueLink = ({ issueKey }: { issueKey: string }) => (
  <Link href={`/browse/${issueKey}`} openNewTab>
    {issueKey}
  </Link>
);
