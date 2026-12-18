import { describe, expect, it } from 'vitest';
import { demoIssue, demoReferences, demoRelations, NAIVE_DIFF } from '../test/fixtures';
import { assembleContext } from './assemble';
import { checkImplementation } from './check';
import { codeSpan, renderCheck } from './render';

describe('codeSpan', () => {
  it('wraps code without backticks in single backticks', () => {
    expect(codeSpan('const LOCKOUT_MINUTES = 30;')).toBe('`const LOCKOUT_MINUTES = 30;`');
  });

  it('keeps backticks in the code by using a longer fence', () => {
    const code = 'return `Invalid email or password. ${remaining} attempts remaining.`;';
    expect(codeSpan(code)).toBe('`` ' + code + ' ``');
  });

  it('uses a fence longer than the longest run of backticks', () => {
    expect(codeSpan('a ``` b')).toBe('```` a ``` b ````');
  });
});

describe('renderCheck evidence', () => {
  it('quotes a template literal from the diff exactly as written', () => {
    const pack = assembleContext(demoIssue('story'), demoRelations(), demoReferences);
    const md = renderCheck(checkImplementation(pack, NAIVE_DIFF));
    expect(md).toContain('`Invalid email or password. ${remaining} attempts remaining.`');
    expect(md).not.toContain("'Invalid email or password. ${remaining} attempts remaining.'");
  });
});
