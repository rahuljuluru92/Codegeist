# signin-service

The sign-in endpoint of a small web shop. `signIn()` checks an email and password and returns either the account id or a message for the customer.

- `src/auth/accounts.ts`: the accounts (in memory for this example).
- `src/auth/audit.ts`: the audit log. Every security event goes here.
- `src/auth/signin.ts`: the sign-in handler.

Run the tests with `npm test`.
