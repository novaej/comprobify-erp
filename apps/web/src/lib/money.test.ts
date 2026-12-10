import { describe, expect, it } from 'vitest';
import { money } from './money';

describe('money', () => {
  it('writes dollars in the reader language, with cents', () => {
    expect(money('29.9', 'es')).toBe('$29,90');
    expect(money('1234.50', 'es')).toBe('$1.234,50');
    expect(money('29.90', 'en')).toBe('$29.90');
    expect(money('4', 'en')).toBe('$4.00');
  });
});
