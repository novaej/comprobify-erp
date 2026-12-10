// Amounts arrive from core as strings with a dot ("29.90"); shown in the person's language, so
// Spanish reads "$29,90" and "$1.234,50". A plain module, for server and client components alike.
export function money(amount: string, locale: string): string {
  return new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-EC', {
    style: 'currency',
    currency: 'USD',
  }).format(amount as Intl.StringNumericLiteral);
}
