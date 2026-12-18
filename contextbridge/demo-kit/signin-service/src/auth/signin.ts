import { findAccount, verifyPassword } from './accounts';
import { auditLog } from './audit';

export interface SignInRequest {
  /** The client's IP address. */
  ip: string;
}

export type SignInResult = { ok: true; accountId: string } | { ok: false; message: string };

export async function signIn(email: string, password: string, request: SignInRequest): Promise<SignInResult> {
  const account = await findAccount(email);
  if (!account || !(await verifyPassword(account, password))) {
    auditLog.record({ type: 'SIGN_IN_FAILED', accountId: account?.id, at: new Date().toISOString() });
    return { ok: false, message: 'Invalid email or password.' };
  }
  auditLog.record({ type: 'SIGN_IN_SUCCEEDED', accountId: account.id, at: new Date().toISOString() });
  return { ok: true, accountId: account.id };
}
