import { describe, expect, it } from 'vitest';
import { canonical, extractQuantities, formatQuantity, isNegative, prohibitedTerms, termList } from './text';

const amounts = (text: string) => extractQuantities(text).map((q) => `${formatQuantity(q)}=${q.base}`);

describe('canonical terms', () => {
  it('brings word forms and synonyms together', () => {
    expect(['locked', 'locking', 'lockout', 'locks'].map(canonical)).toEqual(['lock', 'lock', 'lock', 'lock']);
    expect(['minute', 'minutes', 'mins'].map(canonical)).toEqual(['minute', 'minute', 'minute']);
    expect(['reveal', 'display', 'shown', 'tells'].map(canonical)).toEqual(['show', 'show', 'show', 'show']);
    expect(canonical('the')).toBe('');
  });

  it('reads code identifiers and multi-word terms', () => {
    expect(termList('failedLoginAttempts')).toEqual(['fail', 'signin', 'attempt']);
    expect(termList('MAX_FAILED_ATTEMPTS')).toEqual(['max', 'fail', 'attempt']);
    expect(termList('sign-in')).toEqual(['signin']);
    expect(termList('attemptsByIp')).toEqual(['attempt', 'ip']);
  });
});

describe('extractQuantities', () => {
  it('reads amounts in prose, with words between the number and its unit', () => {
    expect(amounts('After 5 consecutive failed sign-in attempts, lock it for 15 minutes.')).toEqual(['5 attempts=5', '15 minutes=900']);
    expect(amounts('Lockout lasts thirty minutes')).toEqual(['30 minutes=1800']);
    expect(amounts('Passwords need between 8 and 64 characters')).toEqual(['8 characters=8', '64 characters=64']);
    expect(amounts('Respond within 300 ms at p95')).toEqual(['300 milliseconds=0.3']);
    expect(amounts('99.5% of requests')).toEqual(['99.5%=99.5']);
  });

  it('reads amounts in code from names and expressions', () => {
    expect(amounts('export const LOCKOUT_MINUTES = 30;')).toEqual(['30 minutes=1800']);
    expect(amounts('const LOCKOUT_MS = 15 * 60 * 1000;')).toEqual(['900000 milliseconds=900']);
    expect(amounts('if (user.failedAttempts >= 5) {')).toEqual(['5 attempts=5']);
    expect(amounts('{ lockoutMinutes: 15 }')).toEqual(['15 minutes=900']);
    expect(amounts('lockout = timedelta(minutes=30)')).toEqual(['30 minutes=1800']);
    expect(amounts('const lockout = 15 * time.Minute')).toEqual(['15 minutes=900']);
  });

  it('ignores codes, unitless numbers, minimums and unit conversions', () => {
    expect(amounts('Return HTTP 429 Too Many Requests')).toEqual([]);
    expect(amounts('const MIN_PASSWORD_LENGTH = 8;')).toEqual([]);
    expect(amounts('state.lockedUntil = now + LOCKOUT_MINUTES * 60 * 1000;')).toEqual([]);
    expect(amounts('Each event uses ISO 8601 format')).toEqual([]);
    expect(amounts('state.failures += 1;')).toEqual([]);
  });

  it('keeps what an amount is about apart from the words that qualify it', () => {
    const [attempts] = extractQuantities('After 5 consecutive failed attempts, the account is locked.');
    expect(attempts.modifiers).toEqual(['consecutiv', 'fail']);
    expect(attempts.subject).toEqual(['account', 'lock']);
  });
});

describe('negation', () => {
  it('tells prohibitions from limits', () => {
    expect(isNegative('Never reveal how many attempts remain')).toBe(true);
    expect(isNegative('Lock by account, not by IP address')).toBe(true);
    expect(isNegative('No more than 5 attempts')).toBe(false);
    expect(isNegative('Lock the account for 15 minutes')).toBe(false);
  });

  it('finds what a prohibition forbids, up to a contrast or a colon', () => {
    expect(prohibitedTerms('Never reveal how many attempts remain. Show one message.')).toEqual([['show', 'attempt', 'remain']]);
    expect(prohibitedTerms('Lock by account, not by IP address: customers share networks')).toEqual([['ip', 'address']]);
    expect(prohibitedTerms('Do not lock by IP, lock by account instead')).toEqual([['lock', 'ip']]);
    expect(prohibitedTerms('No more than 5 attempts')).toEqual([]);
  });
});
