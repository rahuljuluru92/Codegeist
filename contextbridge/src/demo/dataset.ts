/**
 * The demo scenario: a sign-in lockout story whose real requirements are spread over its epic, a spike, a support bug,
 * a blocking task and two later decisions in comments. The story's own text is out of date in two places, which is
 * exactly what a coding agent misses when it only reads the story.
 *
 * Used by "Load demo data" in the app and by the unit tests, so what judges see is what the tests check.
 */

export const DEMO_LABEL = 'contextbridge-demo';

export type DemoRole = 'epic' | 'story' | 'spike' | 'bug' | 'blocker';

export interface DemoItem {
  role: DemoRole;
  /** Issue type names to try, in order. */
  types: string[];
  summary: string;
  description: string;
  /** Comments, oldest first. "[decision] " lines become Jira's native decision items. */
  comments: string[];
  /** Transition the item to a done status after creating it. */
  done?: boolean;
}

/** Links from the story's point of view: [link type name, direction, other role]. */
export const DEMO_LINKS: Array<{ type: string; storyIs: 'outward' | 'inward'; other: DemoRole }> = [
  { type: 'Relates', storyIs: 'outward', other: 'spike' },
  { type: 'Relates', storyIs: 'outward', other: 'bug' },
  { type: 'Blocks', storyIs: 'inward', other: 'blocker' },
];

export const DEMO_REFERENCE = {
  title: 'Sign-in security guidelines',
  url: 'https://example.com/security/sign-in-guidelines',
};

export const DEMO_ITEMS: DemoItem[] = [
  {
    role: 'epic',
    types: ['Epic'],
    summary: 'Account security hardening',
    description: [
      'Goal: stop credential-stuffing attacks on sign-in without locking out real customers.',
      '## Requirements',
      '- All sign-in responses must return within 300 ms at p95, including refused ones.',
      '- Security events must be written to the audit log.',
      '## Out of scope',
      '- Two-factor authentication (separate epic).',
      '- Admin tools to unlock accounts.',
    ].join('\n'),
    comments: [],
  },
  {
    role: 'story',
    types: ['Story', 'Task'],
    summary: 'Lock accounts after repeated failed sign-ins',
    description: [
      'As a customer, I want my account protected when someone keeps guessing my password, so that attackers cannot get in.',
      '## Acceptance criteria',
      '- After 5 consecutive failed sign-in attempts, the account is locked for 15 minutes.',
      '- A successful sign-in resets the failed-attempt count.',
      '- While the account is locked, sign-in is refused with the message "Your account is temporarily locked. Try again later." even when the password is correct.',
      '- Each failed attempt tells the customer how many attempts remain.',
      '- Every lockout is written to the audit log with the account id and the time.',
      '## Notes',
      'Lock by account, not by IP address: customers behind a shared office network must not lock each other out.',
    ].join('\n'),
    comments: [
      [
        'Decision: Never reveal how many attempts remain. Show the same message, "Invalid email or password.", for every failed attempt. This replaces the attempts-remaining criterion.',
        'Reason: a remaining-attempts count tells attackers how to pace a credential-stuffing run. Agreed with the security team.',
      ].join('\n'),
      [
        '[decision] Lockout lasts 30 minutes, not 15. The fraud team asked for longer lockouts after last month\'s incident.',
      ].join('\n'),
    ],
  },
  {
    role: 'spike',
    types: ['Task', 'Story'],
    summary: 'Spike: lockout policy options',
    description: [
      'Compared a fixed lockout window, exponential backoff and a CAPTCHA.',
      'A CAPTCHA after 3 failed attempts was rejected because of accessibility concerns.',
      '## Decision',
      '- Use a fixed lockout window per account. No exponential backoff for now.',
    ].join('\n'),
    comments: [],
    done: true,
  },
  {
    role: 'bug',
    types: ['Bug', 'Task'],
    summary: 'Customers on shared office networks get locked out together',
    description: [
      'A large customer reported that whole teams were locked out after a few colleagues mistyped their passwords.',
      'Expected: a lockout must only affect the account that failed, never other accounts on the same network.',
    ].join('\n'),
    comments: [],
  },
  {
    role: 'blocker',
    types: ['Task', 'Story'],
    summary: 'Audit log: add a security lockout event type',
    description: [
      'Add an ACCOUNT_LOCKED event type to the audit log.',
      'Each event must include the account id and a UTC timestamp in ISO 8601 format.',
    ].join('\n'),
    comments: [],
  },
];
