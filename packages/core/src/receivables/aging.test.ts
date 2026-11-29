import { describe, expect, it } from 'vitest';
import { agingPage, bucketOf, type AgingRow } from './aging';

// FR-SAL-10: the buckets are by days past the due date.
describe('aging buckets', () => {
  it('puts not-yet-due and due-today invoices in CURRENT', () => {
    expect(bucketOf(-5)).toBe('CURRENT');
    expect(bucketOf(0)).toBe('CURRENT');
  });

  it('puts the late ones by how late', () => {
    expect([1, 30, 31, 60, 61, 90, 91, 400].map(bucketOf)).toEqual([
      'D1_30',
      'D1_30',
      'D31_60',
      'D31_60',
      'D61_90',
      'D61_90',
      'D90_PLUS',
      'D90_PLUS',
    ]);
  });
});

// ADR-024: the screen's pages, oldest due first, each row on exactly one page.
describe('the aging pages', () => {
  const rows: AgingRow[] = Array.from({ length: 7 }, (_, i) => ({
    id: `00000000-0000-7000-8000-00000000000${i}`,
    number: `001-001-00000000${i}`,
    buyerName: 'Ana',
    buyerIdentification: '1710034065',
    issueDate: '2026-10-01',
    // Two invoices share each due date, so the number breaks the tie.
    dueDate: `2026-10-0${1 + Math.floor(i / 2)}`,
    daysOverdue: 50,
    bucket: 'D31_60',
    total: '11.50',
    paid: '0.00',
    balance: '11.50',
  }));
  const numbers = (page: { rows: AgingRow[] }) => page.rows.map((row) => row.number.slice(-1));

  it('walks forward and back again, page by page', () => {
    const first = agingPage(rows, {}, 3);
    expect(numbers(first)).toEqual(['0', '1', '2']);
    expect(first.previous).toBeNull();
    const second = agingPage(rows, { after: first.next! }, 3);
    expect(numbers(second)).toEqual(['3', '4', '5']);
    const last = agingPage(rows, { after: second.next! }, 3);
    expect(numbers(last)).toEqual(['6']);
    expect(last.next).toBeNull();
    expect(numbers(agingPage(rows, { before: last.previous! }, 3))).toEqual(['3', '4', '5']);
    expect(numbers(agingPage(rows, { before: second.previous! }, 3))).toEqual(['0', '1', '2']);
  });

  it('reads a cursor that is not one of ours as the first page', () => {
    expect(numbers(agingPage(rows, { after: 'nonsense' }, 3))).toEqual(['0', '1', '2']);
    expect(agingPage([], {}, 3)).toEqual({ rows: [], next: null, previous: null });
  });
});
