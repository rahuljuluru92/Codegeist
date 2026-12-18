import { toAdf } from '../core/adf';
import type { RawIssue, RawRelation } from '../core/types';
import { DEMO_ITEMS, DEMO_REFERENCE, type DemoRole } from '../demo/dataset';

/** The demo scenario as Jira returns it after "Load demo data": keys DEMO-1..5, comments a week after the story. */
export const KEYS: Record<DemoRole, string> = { epic: 'DEMO-1', story: 'DEMO-2', spike: 'DEMO-3', bug: 'DEMO-4', blocker: 'DEMO-5' };

const CREATED = '2026-12-01T09:00:00.000+0000';
const COMMENT_DATES = ['2026-12-08T10:00:00.000+0000', '2026-12-12T15:30:00.000+0000'];

export function demoIssue(role: DemoRole): RawIssue {
  const item = DEMO_ITEMS.find((i) => i.role === role)!;
  return {
    key: KEYS[role],
    id: String(10000 + Object.keys(KEYS).indexOf(role)),
    summary: item.summary,
    type: item.types[0],
    status: item.done ? 'Done' : 'To Do',
    statusCategory: item.done ? 'done' : 'new',
    labels: ['contextbridge-demo'],
    components: [],
    fixVersions: [],
    created: CREATED,
    updated: CREATED,
    description: toAdf(item.description),
    criteriaFields: [],
    comments: item.comments.map((body, i) => ({
      id: String(20000 + i),
      author: 'Priya Shah',
      created: COMMENT_DATES[i],
      body: toAdf(body),
      restricted: false,
    })),
    url: `https://example.atlassian.net/browse/${KEYS[role]}`,
  };
}

export function demoRelations(): RawRelation[] {
  return [
    { key: KEYS.epic, relationship: 'parent', issue: demoIssue('epic') },
    { key: KEYS.spike, relationship: 'relates to', issue: demoIssue('spike') },
    { key: KEYS.bug, relationship: 'relates to', issue: demoIssue('bug') },
    { key: KEYS.blocker, relationship: 'is blocked by', issue: demoIssue('blocker') },
  ];
}

export const demoReferences = [{ title: DEMO_REFERENCE.title, url: DEMO_REFERENCE.url, kind: 'Web link' }];

/** What an agent writes from the story text alone: 15 minutes, a remaining-attempts message, keyed by IP, no audit event. */
export const NAIVE_DIFF = `diff --git a/src/auth/lockout.ts b/src/auth/lockout.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/auth/lockout.ts
@@ -0,0 +1,26 @@
+export const MAX_FAILED_ATTEMPTS = 5;
+export const LOCKOUT_MINUTES = 15;
+
+interface AttemptState {
+  failures: number;
+  lockedUntil?: number;
+}
+
+const attemptsByIp = new Map<string, AttemptState>();
+
+export function isLocked(ip: string, now = Date.now()): boolean {
+  const state = attemptsByIp.get(ip);
+  return !!state?.lockedUntil && state.lockedUntil > now;
+}
+
+export function recordFailure(ip: string, now = Date.now()): AttemptState {
+  const state = attemptsByIp.get(ip) ?? { failures: 0 };
+  state.failures += 1;
+  if (state.failures >= MAX_FAILED_ATTEMPTS) state.lockedUntil = now + LOCKOUT_MINUTES * 60 * 1000;
+  attemptsByIp.set(ip, state);
+  return state;
+}
+
+export function resetFailures(ip: string): void {
+  attemptsByIp.delete(ip);
+}
diff --git a/src/auth/signin.ts b/src/auth/signin.ts
index 2222222..3333333 100644
--- a/src/auth/signin.ts
+++ b/src/auth/signin.ts
@@ -1,12 +1,22 @@
 import { findAccount, verifyPassword } from './accounts';
+import { isLocked, recordFailure, resetFailures, MAX_FAILED_ATTEMPTS } from './lockout';

-export async function signIn(email: string, password: string) {
+export async function signIn(email: string, password: string, ip: string) {
+  if (isLocked(ip)) {
+    return { ok: false, message: 'Your account is temporarily locked. Try again later.' };
+  }
   const account = await findAccount(email);
   if (!account || !(await verifyPassword(account, password))) {
-    return { ok: false, message: 'Invalid email or password.' };
+    const state = recordFailure(ip);
+    const remaining = Math.max(0, MAX_FAILED_ATTEMPTS - state.failures);
+    return { ok: false, message: \`Invalid email or password. \${remaining} attempts remaining.\` };
   }
+  resetFailures(ip);
   return { ok: true, account };
 }
`;

/** What an agent writes with the full context: 30 minutes, one generic message, keyed by account, audited, tested. */
export const INFORMED_DIFF = `Lock accounts after repeated failed sign-ins (DEMO-2)

Covers AC-1 (with the 30-minute lockout from D-3), AC-2, AC-3 and AC-5. AC-4 is superseded by D-2.

diff --git a/src/auth/lockout.ts b/src/auth/lockout.ts
new file mode 100644
index 0000000..1111111
--- /dev/null
+++ b/src/auth/lockout.ts
@@ -0,0 +1,31 @@
+import { audit } from './audit';
+
+export const MAX_FAILED_ATTEMPTS = 5;
+export const LOCKOUT_MINUTES = 30;
+
+interface LockoutState {
+  failures: number;
+  lockedUntil?: number;
+}
+
+const stateByAccount = new Map<string, LockoutState>();
+
+export function isLocked(accountId: string, now = Date.now()): boolean {
+  const state = stateByAccount.get(accountId);
+  return !!state?.lockedUntil && state.lockedUntil > now;
+}
+
+export function recordFailure(accountId: string, now = Date.now()): LockoutState {
+  const state = stateByAccount.get(accountId) ?? { failures: 0 };
+  state.failures += 1;
+  if (state.failures >= MAX_FAILED_ATTEMPTS) {
+    state.lockedUntil = now + LOCKOUT_MINUTES * 60 * 1000;
+    state.failures = 0;
+    audit.record({ type: 'ACCOUNT_LOCKED', accountId, at: new Date(now).toISOString() });
+  }
+  stateByAccount.set(accountId, state);
+  return state;
+}
+
+export function resetFailures(accountId: string): void {
+  stateByAccount.delete(accountId);
+}
diff --git a/src/auth/signin.ts b/src/auth/signin.ts
index 2222222..3333333 100644
--- a/src/auth/signin.ts
+++ b/src/auth/signin.ts
@@ -1,12 +1,20 @@
 import { findAccount, verifyPassword } from './accounts';
+import { isLocked, recordFailure, resetFailures } from './lockout';

 export async function signIn(email: string, password: string) {
   const account = await findAccount(email);
+  if (account && isLocked(account.id)) {
+    return { ok: false, message: 'Your account is temporarily locked. Try again later.' };
+  }
   if (!account || !(await verifyPassword(account, password))) {
+    if (account) recordFailure(account.id);
     return { ok: false, message: 'Invalid email or password.' };
   }
+  resetFailures(account.id);
   return { ok: true, account };
 }
diff --git a/src/auth/lockout.test.ts b/src/auth/lockout.test.ts
new file mode 100644
index 0000000..4444444
--- /dev/null
+++ b/src/auth/lockout.test.ts
@@ -0,0 +1,40 @@
+import { describe, expect, it } from 'vitest';
+import { signIn } from './signin';
+import { audit } from './audit';
+
+describe('account lockout', () => {
+  it('locks the account for 30 minutes after 5 consecutive failed sign-in attempts', async () => {
+    for (let i = 0; i < 5; i++) await signIn('ana@example.com', 'wrong');
+    const locked = await signIn('ana@example.com', 'correct-password');
+    expect(locked.message).toBe('Your account is temporarily locked. Try again later.');
+  });
+
+  it('resets the failed attempt count after a successful sign-in', async () => {
+    for (let i = 0; i < 4; i++) await signIn('ben@example.com', 'wrong');
+    await signIn('ben@example.com', 'correct-password');
+    const result = await signIn('ben@example.com', 'wrong');
+    expect(result.message).toBe('Invalid email or password.');
+  });
+
+  it('writes an ACCOUNT_LOCKED audit event with the account id and time', async () => {
+    for (let i = 0; i < 5; i++) await signIn('cara@example.com', 'wrong');
+    expect(audit.events.at(-1)).toMatchObject({ type: 'ACCOUNT_LOCKED', accountId: 'cara' });
+  });
+
+  it('uses the same message for every failed attempt', async () => {
+    const first = await signIn('dev@example.com', 'wrong');
+    const second = await signIn('dev@example.com', 'wrong');
+    expect(first.message).toBe(second.message);
+  });
+});
`;

/** A plan in prose, as an agent writes before coding. */
export const INFORMED_PLAN = `Plan for DEMO-2:
1. AC-1: count consecutive failed sign-in attempts per account; after 5 failed attempts, lock the account for 30 minutes (D-3 replaced 15 minutes).
2. AC-2: reset the failed-attempt count after a successful sign-in.
3. AC-3: while locked, refuse sign-in with "Your account is temporarily locked. Try again later." even with the right password.
4. AC-5: write an ACCOUNT_LOCKED audit log event with the account id and the time (UTC, ISO 8601).
5. Show "Invalid email or password." for every failed attempt.
6. Add unit tests for each criterion.`;
