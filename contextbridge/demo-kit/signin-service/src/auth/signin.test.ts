import { describe, expect, it } from 'vitest';
import { signIn } from './signin';

const request = { ip: '198.51.100.7' };

describe('signIn', () => {
  it('accepts the right password', async () => {
    expect(await signIn('alice@example.com', 'correct-horse', request)).toEqual({ ok: true, accountId: 'acc-1001' });
  });

  it('refuses a wrong password without saying which part was wrong', async () => {
    expect(await signIn('alice@example.com', 'nope', request)).toEqual({ ok: false, message: 'Invalid email or password.' });
    expect(await signIn('nobody@example.com', 'nope', request)).toEqual({ ok: false, message: 'Invalid email or password.' });
  });
});
