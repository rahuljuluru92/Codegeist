import { describe, expect, it } from 'vitest';
import { demoIssue, demoReferences, demoRelations, KEYS } from '../test/fixtures';
import { assembleContext } from './assemble';
import { renderContext } from './render';

const pack = () => assembleContext(demoIssue('story'), demoRelations(), demoReferences);

describe('assembleContext on the demo scenario', () => {
  it('numbers the story criteria in document order', () => {
    const p = pack();
    expect(p.criteria.map((c) => c.id)).toEqual(['AC-1', 'AC-2', 'AC-3', 'AC-4', 'AC-5']);
    expect(p.criteria[0].text).toBe('After 5 consecutive failed sign-in attempts, the account is locked for 15 minutes.');
  });

  it('collects decisions from comments and linked items, oldest first', () => {
    const p = pack();
    expect(p.decisions.map((d) => [d.id, d.source.issueKey, d.source.place])).toEqual([
      ['D-1', KEYS.spike, 'description'],
      ['D-2', KEYS.story, 'comment'],
      ['D-3', KEYS.story, 'comment'],
    ]);
    expect(p.decisions[1].text).toMatch(/^Never reveal how many attempts remain/);
    expect(p.decisions[1].rationale).toMatch(/credential-stuffing/);
    expect(p.decisions[2].text).toMatch(/^Lockout lasts 30 minutes, not 15/);
  });

  it('finds the two places where the story is out of date, and which decision replaces it', () => {
    const p = pack();
    expect(p.conflicts).toHaveLength(2);
    const value = p.conflicts.find((c) => c.kind === 'value')!;
    expect([value.a.ref, value.a.amount, value.b.ref, value.b.amount]).toEqual(['AC-1', '15 minutes', 'D-3', '30 minutes']);
    expect(value.resolution).toMatch(/D-3 is newer/);
    const polarity = p.conflicts.find((c) => c.kind === 'polarity')!;
    expect([polarity.a.ref, polarity.b.ref]).toEqual(['AC-4', 'D-2']);
    expect(p.criteria[3].supersededBy).toBe('D-2');
    expect(p.criteria[0].amendedBy).toEqual({ ref: 'D-3', amount: '30 minutes' });
  });

  it('does not mistake the rejected CAPTCHA after 3 attempts for a conflict with the 5-attempt lockout', () => {
    const p = pack();
    expect(p.requirements.some((r) => /CAPTCHA after 3 failed attempts/.test(r.text))).toBe(true);
    expect(p.conflicts.every((c) => !/CAPTCHA/.test(c.a.text + c.b.text))).toBe(true);
  });

  it('brings in requirements from the epic, the support bug, the blocker and the story notes', () => {
    const texts = pack().requirements.map((r) => `${r.source.issueKey}: ${r.text}`);
    expect(texts).toEqual(
      expect.arrayContaining([
        `${KEYS.story}: Lock by account, not by IP address: customers behind a shared office network must not lock each other out.`,
        `${KEYS.epic}: All sign-in responses must return within 300 ms at p95, including refused ones.`,
        `${KEYS.bug}: Expected: a lockout must only affect the account that failed, never other accounts on the same network.`,
        `${KEYS.blocker}: Each event must include the account id and a UTC timestamp in ISO 8601 format.`,
      ]),
    );
  });

  it('lists the open blocker, the epic out-of-scope items and the reference', () => {
    const p = pack();
    expect(p.openBlockers.map((b) => b.key)).toEqual([KEYS.blocker]);
    expect(p.outOfScope.map((o) => o.text)).toEqual(['Two-factor authentication (separate epic).', 'Admin tools to unlock accounts.']);
    expect(p.references).toHaveLength(1);
    expect(p.notes).toEqual([]);
  });

  it('notes linked items the user cannot read', () => {
    const relations = [...demoRelations(), { key: 'SEC-9', relationship: 'relates to', issue: null }];
    const p = assembleContext(demoIssue('story'), relations);
    expect(p.notes[0]).toMatch(/1 linked item is not readable/);
    expect(p.linked.find((l) => l.key === 'SEC-9')?.readable).toBe(false);
  });
});

describe('renderContext', () => {
  it('gives an agent the criteria, decisions, conflicts and how to use them', () => {
    const md = renderContext(pack());
    expect(md).toContain(`# ${KEYS.story}: Lock accounts after repeated failed sign-ins`);
    expect(md).toContain('- AC-1 [AMOUNT CHANGED by D-3 to 30 minutes]: After 5 consecutive failed sign-in attempts');
    expect(md).toContain('- AC-4 [SUPERSEDED by D-2: do not build this]: Each failed attempt tells the customer how many attempts remain.');
    expect(md).toContain('## Conflicts to resolve (2)');
    expect(md).toContain('OPEN BLOCKER');
    expect(md).toContain('## Out of scope: do not build these');
    expect(md).toContain('call check-implementation');
    expect(md.length).toBeLessThan(9000);
  });
});
