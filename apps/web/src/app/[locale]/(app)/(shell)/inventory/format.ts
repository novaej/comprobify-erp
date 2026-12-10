import { numberFormat } from '@comprobify/core/format';
// Quantities keep up to six decimals and drop the trailing zeros, from the decimal string.
export const quantityFormat = (locale: string) => numberFormat(locale, 6);
