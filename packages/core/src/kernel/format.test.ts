import { describe, expect, it } from 'vitest';
import { costFormat, formatMoney, numberFormat, numberLocale } from './format';

describe('the reading format', () => {
  it('writes money in the reader language, with two places', () => {
    expect(formatMoney('29.9', 'es')).toBe('$29,90');
    expect(formatMoney('1234.50', 'es')).toBe('$1.234,50');
    expect(formatMoney('29.90', 'en')).toBe('$29.90');
    expect(formatMoney('4', 'en')).toBe('$4.00');
  });

  it('keeps a cost to six places, and a quantity without trailing zeros', () => {
    expect(costFormat('es').format('2.253456' as Intl.StringNumericLiteral)).toBe('$2,253456');
    expect(costFormat('es').format('5.5' as Intl.StringNumericLiteral)).toBe('$5,50');
    expect(numberFormat('es', 6).format('1234.500' as Intl.StringNumericLiteral)).toBe('1.234,5');
  });

  it('takes the app language or a full tag', () => {
    expect(numberLocale('es')).toBe('es-EC');
    expect(numberLocale('en-US')).toBe('en-US');
    expect(numberLocale('fr')).toBe('es-EC');
  });
});
