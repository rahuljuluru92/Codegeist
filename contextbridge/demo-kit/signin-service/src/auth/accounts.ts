export interface Account {
  id: string;
  email: string;
  password: string;
}

// In memory for this example. A real service would store password hashes in a database.
const ACCOUNTS: Account[] = [
  { id: 'acc-1001', email: 'alice@example.com', password: 'correct-horse' },
  { id: 'acc-1002', email: 'bob@example.com', password: 'battery-staple' },
];

export async function findAccount(email: string): Promise<Account | undefined> {
  return ACCOUNTS.find((a) => a.email === email.trim().toLowerCase());
}

export async function verifyPassword(account: Account, password: string): Promise<boolean> {
  return account.password === password;
}
