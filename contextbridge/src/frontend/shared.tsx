import React from 'react';
import { Link } from '@forge/react';
import { invoke } from '@forge/bridge';
import type { CriterionStatus, DecisionStatus } from '../core/types';
import type { Result } from '../shared/result';

/** Used by both the project page and the issue panel. */

export type LozengeAppearance = 'default' | 'success' | 'removed' | 'moved' | 'inprogress' | 'new';

export const CRITERION_STATUS: Record<CriterionStatus, { label: string; appearance: LozengeAppearance }> = {
  covered: { label: 'covered', appearance: 'success' },
  partial: { label: 'partly covered', appearance: 'moved' },
  missing: { label: 'missing', appearance: 'removed' },
  contradicted: { label: 'contradicted', appearance: 'removed' },
  superseded: { label: 'replaced', appearance: 'default' },
};

export const DECISION_STATUS: Record<DecisionStatus, { label: string; appearance: LozengeAppearance }> = {
  followed: { label: 'followed', appearance: 'success' },
  'not evident': { label: 'not evident', appearance: 'default' },
  'possibly violated': { label: 'possibly violated', appearance: 'moved' },
  contradicted: { label: 'contradicted', appearance: 'removed' },
};

export const VERDICT: Record<'COVERED' | 'GAPS' | 'CONFLICTS', { label: string; appearance: LozengeAppearance }> = {
  COVERED: { label: 'Covers every current criterion', appearance: 'success' },
  GAPS: { label: 'Gaps', appearance: 'moved' },
  CONFLICTS: { label: 'Conflicts with the work item', appearance: 'removed' },
};

export async function call<T>(key: string, payload?: Record<string, unknown>): Promise<T> {
  const res = (await invoke<Result<T>>(key, payload)) as Result<T>;
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export const IssueLink = ({ issueKey }: { issueKey: string }): React.ReactElement => (
  <Link href={`/browse/${issueKey}`} openNewTab>
    {issueKey}
  </Link>
);

export function shortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
}
