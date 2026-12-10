// The one place that decides how numbers and money read to a person: screens, notifications,
// emails and the admin area all format through here, so a change of style is one edit, and lint
// refuses `new Intl.NumberFormat` anywhere else. Spanish follows Ecuador ($1.234,50), English the
// US ($1,234.50). No imports: client components use it too (`@comprobify/core/format`). Values
// machines read (XML, CSV, the database) never pass here.

// The app's language ('es', 'en') or a full tag ('es-EC', 'en-US') to the tag numbers use.
export const NUMBER_LOCALES = { es: 'es-EC', en: 'en-US' } as const;
export const numberLocale = (locale: string): string =>
  locale.startsWith('en') ? NUMBER_LOCALES.en : NUMBER_LOCALES.es;

const build = (locale: string, options?: Intl.NumberFormatOptions) =>
  // eslint-disable-next-line no-restricted-syntax -- the one place a number format is built
  new Intl.NumberFormat(numberLocale(locale), options);

const USD = { style: 'currency', currency: 'USD' } as const;

// Money: always two places. "$29,90".
export const moneyFormat = (locale: string) => build(locale, USD);

// A unit price or cost as stored: two places at least, up to SRI's six. "$2,253456".
export const costFormat = (locale: string) =>
  build(locale, { ...USD, minimumFractionDigits: 2, maximumFractionDigits: 6 });

// A quantity or count, without trailing zeros; `places` caps the decimals (Intl's default, 3,
// when left out).
export const numberFormat = (locale: string, places?: number) =>
  build(locale, places === undefined ? undefined : { maximumFractionDigits: places });

// Amounts arrive as strings ("29.90"); Intl reads them whole, never through a float.
export const formatMoney = (amount: string, locale: string): string =>
  moneyFormat(locale).format(amount as Intl.StringNumericLiteral);

// A list price on the public pages: whole dollars drop the cents. "$29,90", "$150".
export const formatListPrice = (amount: string, locale: string): string =>
  build(locale, {
    ...USD,
    minimumFractionDigits: Number.isInteger(Number(amount)) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(amount as Intl.StringNumericLiteral);
