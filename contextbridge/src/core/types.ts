/** Shapes shared by the context assembly, the check and the renderers. Nothing here talks to Jira. */

/** Rich text as Jira returns it: Atlassian Document Format, plain text, or nothing. */
export type RichText = AdfNode | string | null | undefined;

export interface AdfNode {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: Array<{ type: string; attrs?: Record<string, unknown> }>;
  content?: AdfNode[];
}

export interface RawComment {
  id: string;
  author: string;
  created: string;
  updated?: string;
  body: RichText;
  /** True when Jira limits the comment to a role or group. */
  restricted: boolean;
}

/** One Jira work item as ContextBridge needs it, already read from the API. */
export interface RawIssue {
  key: string;
  id: string;
  summary: string;
  type: string;
  status: string;
  /** Jira's status category key: new, indeterminate or done. */
  statusCategory: string;
  priority?: string;
  labels: string[];
  components: string[];
  fixVersions: string[];
  created?: string;
  updated?: string;
  /** When the description was last edited (from the history), else when the item was created. */
  descriptionDate?: string;
  description: RichText;
  /** Values of custom fields named like "Acceptance criteria" or "Definition of done", with when each was last edited. */
  criteriaFields: Array<{ name: string; value: RichText; date?: string }>;
  comments: RawComment[];
  url?: string;
}

/** A work item connected to the one being worked on. */
export interface RawRelation {
  key: string;
  /** How it relates, from the focus issue's side: parent, child, subtask, blocks, is blocked by, relates to... */
  relationship: string;
  /** Null when the issue could not be read (deleted, or not visible to the user). */
  issue: RawIssue | null;
  /** What the link itself says, used when the issue could not be read. */
  summary?: string;
  status?: string;
  statusCategory?: string;
  type?: string;
}

export interface RawReference {
  title: string;
  url: string;
  /** Application or relationship, for example Confluence or "mentioned in". */
  kind: string;
}

/** Where a statement came from, so an agent can cite it and a person can check it. */
export interface SourceRef {
  issueKey: string;
  /** description, a criteria field name, or comment. */
  place: string;
  commentId?: string;
  author?: string;
  /** ISO timestamp of the description's last update or the comment's creation. */
  date?: string;
}

export interface Criterion {
  /** AC-1, AC-2... in document order, so ids stay stable while the description does. */
  id: string;
  text: string;
  source: SourceRef;
  /** Checked in a Jira task list. */
  done?: boolean;
  /** A newer decision that replaces this criterion entirely. */
  supersededBy?: string;
  /** A newer decision that changes an amount in this criterion, and the new amount. */
  amendedBy?: { ref: string; amount: string };
}

export interface Decision {
  /** D-1, D-2... oldest first, so new decisions get new ids and old ids never move. */
  id: string;
  text: string;
  /** The reason given with it, if any. Shown, but not used to match code. */
  rationale?: string;
  source: SourceRef;
  status: 'active' | 'superseded';
  /** The id of the newer statement that replaced this one. */
  supersededBy?: string;
}

/** A requirement stated outside the acceptance criteria: in the parent, a linked item, or elsewhere in the description. */
export interface Requirement {
  id: string;
  text: string;
  source: SourceRef;
}

export interface LinkedItem {
  key: string;
  summary: string;
  type: string;
  status: string;
  statusCategory: string;
  relationship: string;
  readable: boolean;
  /** The start of its description, for orientation. */
  excerpt?: string;
}

export interface ConflictSide {
  /** AC-2, D-1 or R-3. */
  ref: string;
  issueKey: string;
  text: string;
  date?: string;
  /** The disputed amount, for value conflicts: "15 minutes". */
  amount?: string;
}

export interface Conflict {
  id: string;
  /** value: two statements give different amounts for the same thing. polarity: one requires what the other forbids. */
  kind: 'value' | 'polarity';
  a: ConflictSide;
  b: ConflictSide;
  /** Terms both sides talk about. */
  about: string[];
  /** Which side is newer, when both have dates. */
  newer?: 'a' | 'b';
  /** Set when the newer side is a decision that says it replaces the older one. */
  resolution?: string;
}

export interface WorkItemSummary {
  key: string;
  summary: string;
  type: string;
  status: string;
  statusCategory: string;
  priority?: string;
  labels: string[];
  components: string[];
  fixVersions: string[];
  updated?: string;
  url?: string;
  /** The description as plain text, without the parts returned as criteria, scope or decisions, clipped. */
  description: string;
}

/** Everything a coding agent needs to know about a work item before changing code, in one object. */
export interface ContextPack {
  issue: WorkItemSummary;
  criteria: Criterion[];
  decisions: Decision[];
  requirements: Requirement[];
  outOfScope: Array<{ text: string; source: SourceRef }>;
  linked: LinkedItem[];
  conflicts: Conflict[];
  openBlockers: LinkedItem[];
  references: RawReference[];
  /** Things the agent should know about the assembly itself: unreadable items, nothing found, truncation. */
  notes: string[];
}

export type CriterionStatus = 'covered' | 'partial' | 'missing' | 'contradicted' | 'superseded';

export interface Evidence {
  /** file:line for a diff, or "plan line n". */
  where: string;
  text: string;
  test: boolean;
}

export interface CriterionResult {
  id: string;
  text: string;
  status: CriterionStatus;
  /** Share of the criterion's terms the implementation mentions, 0..1. */
  score: number;
  matched: string[];
  missing: string[];
  evidence: Evidence[];
  /** Whether a changed test file covers it. Null when the input has no test files at all. */
  tested: boolean | null;
  /** Why it is contradicted or only partly covered. */
  problems: string[];
}

export type DecisionStatus = 'followed' | 'not evident' | 'possibly violated' | 'contradicted';

export interface DecisionResult {
  id: string;
  text: string;
  status: DecisionStatus;
  problems: string[];
  evidence: Evidence[];
}

export interface CheckReport {
  issueKey: string;
  summary: string;
  inputKind: 'diff' | 'plan';
  verdict: 'COVERED' | 'GAPS' | 'CONFLICTS';
  criteria: CriterionResult[];
  decisions: DecisionResult[];
  /** Requirements (R-n) the implementation disagrees with: a different amount, or something they forbid. */
  requirementConflicts: Array<{ ref: string; issueKey: string; text: string; problem: string }>;
  /** Conflicts between linked items, and which side the implementation follows. */
  linkedConflicts: Array<{ conflict: Conflict; follows?: 'a' | 'b' | 'neither' }>;
  scopeCreep: string[];
  files: string[];
  testFiles: string[];
  nextSteps: string[];
  notes: string[];
}
