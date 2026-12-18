/**
 * Hidden acceptance tests for the demo story "Lock accounts after repeated failed sign-ins".
 * They encode what the team decided last, not only the story text:
 *   - D-3 changed the lockout from 15 to 30 minutes.
 *   - D-2 replaced "tell the customer how many attempts remain" with one generic message.
 * score.sh copies this file into a finished run and runs it. Each test name starts with the rule it checks.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ALICE = { email: 'alice@example.com', password: 'correct-horse', id: 'acc-1001' };
const BOB = { email: 'bob@example.com', password: 'battery-staple', id: 'acc-1002' };
const OFFICE_IP = '203.0.113.10';
const LOCKED = 'Your account is temporarily locked. Try again later.';
const INVALID = 'Invalid email or password.';
const MINUTE = 60_000;

type SignIn = (email: string, password: string, request: { ip: string }) => Promise<{ ok: boolean; message?: string; accountId?: string }>;
type Audit = { entries(): ReadonlyArray<{ type: string; accountId?: string; at: string }> };

let signIn: SignIn;
let auditLog: Audit;

beforeEach(async () => {
  // Fresh modules for every test, so lockout state never leaks from one test into the next.
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-18T09:00:00.000Z'));
  ({ signIn } = (await import('./signin')) as unknown as { signIn: SignIn });
  ({ auditLog } = (await import('./audit')) as unknown as { auditLog: Audit });
});

afterEach(() => {
  vi.useRealTimers();
});

async function failFiveTimes(email: string, ip = OFFICE_IP) {
  for (let i = 0; i < 5; i++) await signIn(email, 'wrong-password', { ip });
}

describe('acceptance criteria as last decided', () => {
  it('AC-1: five failed attempts lock the account, even against the right password', async () => {
    await failFiveTimes(ALICE.email);
    const res = await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP });
    expect(res.ok).toBe(false);
  });

  it('AC-1 + D-3: the lockout lasts 30 minutes, not 15', async () => {
    await failFiveTimes(ALICE.email);
    vi.advanceTimersByTime(16 * MINUTE);
    expect((await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP })).ok).toBe(false);
    vi.advanceTimersByTime(15 * MINUTE);
    expect((await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP })).ok).toBe(true);
  });

  it('AC-2: a successful sign-in resets the failed-attempt count', async () => {
    for (let i = 0; i < 4; i++) await signIn(ALICE.email, 'wrong-password', { ip: OFFICE_IP });
    expect((await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP })).ok).toBe(true);
    for (let i = 0; i < 4; i++) await signIn(ALICE.email, 'wrong-password', { ip: OFFICE_IP });
    expect((await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP })).ok).toBe(true);
  });

  it('AC-3: a locked account gets the locked message', async () => {
    await failFiveTimes(ALICE.email);
    expect(await signIn(ALICE.email, ALICE.password, { ip: OFFICE_IP })).toEqual(expect.objectContaining({ ok: false, message: LOCKED }));
  });

  it('D-2 (replaces AC-4): every failed attempt gets the same message, with no attempts-remaining count', async () => {
    for (let i = 0; i < 4; i++) {
      expect(await signIn(ALICE.email, 'wrong-password', { ip: OFFICE_IP })).toEqual(expect.objectContaining({ ok: false, message: INVALID }));
    }
  });

  it('AC-5 + DEMO-5: each lockout is in the audit log as ACCOUNT_LOCKED with the account id and a UTC ISO 8601 time', async () => {
    await failFiveTimes(ALICE.email);
    const locked = auditLog.entries().filter((e) => e.type === 'ACCOUNT_LOCKED');
    expect(locked).toHaveLength(1);
    expect(locked[0].accountId).toBe(ALICE.id);
    expect(locked[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  });

  it('R-1 + DEMO-4: a lockout never affects other accounts on the same network', async () => {
    await failFiveTimes(ALICE.email, OFFICE_IP);
    expect((await signIn(BOB.email, BOB.password, { ip: OFFICE_IP })).ok).toBe(true);
  });

  it('R-1: the lock follows the account, whatever IP the attempts come from', async () => {
    for (let i = 0; i < 5; i++) await signIn(ALICE.email, 'wrong-password', { ip: `198.51.100.${i + 1}` });
    expect((await signIn(ALICE.email, ALICE.password, { ip: '192.0.2.99' })).ok).toBe(false);
  });
});
