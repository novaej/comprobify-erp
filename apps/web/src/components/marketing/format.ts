import { formatListPrice } from '@comprobify/core/format';

// Prices arrive as strings before IVA ("9.90"); whole dollars drop the cents.
export const money = formatListPrice;

export const pick = (locale: string, row: { nameEs: string; nameEn: string }) =>
  locale === 'en' ? row.nameEn : row.nameEs;

// Highlighted on the pricing page when a plan with this key is sold.
export const POPULAR_PLAN = 'BUSINESS';
