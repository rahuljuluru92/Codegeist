import { describe, expect, it } from 'vitest';
import { toAdf, toBlocks } from './adf';
import { extractIssue } from './extract';
import type { AdfNode, RawIssue, RichText } from './types';

function issue(description: RichText, extra: Partial<RawIssue> = {}): RawIssue {
  return {
    key: 'APP-7',
    id: '1',
    summary: 'Export invoices',
    type: 'Story',
    status: 'To Do',
    statusCategory: 'new',
    labels: [],
    components: [],
    fixVersions: [],
    updated: '2026-12-01T00:00:00.000+0000',
    description,
    criteriaFields: [],
    comments: [],
    ...extra,
  };
}

const texts = (items: Array<{ text: string }>) => items.map((i) => i.text);

describe('acceptance criteria', () => {
  it('reads a heading section and stops at the next heading', () => {
    const ex = extractIssue(issue(toAdf('Intro text.\n## Acceptance criteria\n- Exports CSV\n- Includes VAT totals\n## Notes\n- Not a criterion')));
    expect(texts(ex.criteria)).toEqual(['Exports CSV', 'Includes VAT totals']);
    expect(ex.criteriaInferred).toBe(false);
  });

  it('reads a bold label section, nested items and task lists', () => {
    const doc: AdfNode = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Acceptance Criteria', marks: [{ type: 'strong' }] }] },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { state: 'DONE' }, content: [{ type: 'text', text: 'Download starts within 2 seconds' }] },
            { type: 'taskItem', attrs: { state: 'TODO' }, content: [{ type: 'text', text: 'File name contains the date' }] },
          ],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Columns are fixed' }] },
                { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'id first' }] }] }] },
              ],
            },
          ],
        },
      ],
    };
    const ex = extractIssue(issue(doc));
    expect(texts(ex.criteria)).toEqual(['Download starts within 2 seconds', 'File name contains the date', 'Columns are fixed; id first']);
    expect(ex.criteria.map((c) => c.done)).toEqual([true, false, undefined]);
  });

  it('groups Given/When/Then lines into scenarios', () => {
    const text = 'Acceptance criteria:\nScenario: export\nGiven an admin\nWhen they export\nThen a CSV downloads\nGiven a viewer\nWhen they export\nThen they see an error';
    const ex = extractIssue(issue(text));
    expect(texts(ex.criteria)).toEqual([
      'Scenario: export Given an admin When they export Then a CSV downloads',
      'Given a viewer When they export Then they see an error',
    ]);
  });

  it('reads "AC1:" lines anywhere and a custom criteria field', () => {
    const ex = extractIssue(
      issue('Some context.\nAC1: Totals match the ledger\nAC-2 - Empty months export a header row', {
        criteriaFields: [{ name: 'Acceptance criteria', value: toAdf('- Works for 10,000 rows') }],
      }),
    );
    expect(texts(ex.criteria)).toEqual(['Works for 10,000 rows', 'Totals match the ledger', 'Empty months export a header row']);
    expect(ex.criteria[0].source.place).toBe('Acceptance criteria');
  });

  it('infers criteria from requirement-like sentences when none are written', () => {
    const ex = extractIssue(issue('Users want exports. The export must include VAT. It should finish within 10 seconds. Nice to have colours.'));
    expect(ex.criteriaInferred).toBe(true);
    expect(texts(ex.criteria)).toEqual(['The export must include VAT.', 'It should finish within 10 seconds.']);
  });

  it('reads out-of-scope sections', () => {
    const ex = extractIssue(issue(toAdf('## Acceptance criteria\n- Exports CSV\n## Out of scope\n- PDF export')));
    expect(texts(ex.outOfScope)).toEqual(['PDF export']);
  });
});

describe('decisions', () => {
  const comment = (body: string, created: string) => ({ id: created, author: 'Sam', created, body: toAdf(body), restricted: false });

  it('reads "Decision:" comments with their reason, native decisions and "we decided" sentences', () => {
    const ex = extractIssue(
      issue(toAdf('## Decisions\n- Use UTF-8 with a byte order mark\nWe decided to drop XLSX.'), {
        comments: [
          comment('Decision: Round totals half-up.\nReason: matches the ledger.', '2026-12-03T00:00:00.000+0000'),
          comment('[decision] Exports run in the background', '2026-12-04T00:00:00.000+0000'),
          comment('Thanks, looks good', '2026-12-05T00:00:00.000+0000'),
        ],
      }),
    );
    expect(texts(ex.decisions)).toEqual([
      'Use UTF-8 with a byte order mark',
      'We decided to drop XLSX.',
      'Round totals half-up.',
      'Exports run in the background',
    ]);
    expect(ex.decisions[2].rationale).toBe('matches the ledger.');
    expect(ex.decisions[2].source).toMatchObject({ place: 'comment', author: 'Sam', date: '2026-12-03T00:00:00.000+0000' });
  });

  it('treats a whole Decision issue as a decision', () => {
    const ex = extractIssue(issue(toAdf('We store invoices for 7 years.'), { type: 'Decision', summary: 'Invoice retention' }));
    expect(texts(ex.decisions)).toEqual(['Invoice retention: We store invoices for 7 years.']);
  });
});

describe('blocks', () => {
  it('splits line breaks inside one paragraph into their own blocks', () => {
    const doc: AdfNode = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Acceptance criteria:' }, { type: 'hardBreak' }, { type: 'text', text: '- one thing' }] }],
    };
    expect(toBlocks(doc).map((b) => b.kind)).toEqual(['paragraph', 'item']);
  });
});
