import { isDomainError, recordDataExport, stockValuation, toCsv } from '@comprobify/core';
import { getTranslations } from 'next-intl/server';
import { getRuntime } from '@/server/runtime';
import { loadShell } from '@/server/shell';

// FR-INV-5: the valuation's lines, in the format the locale's spreadsheet opens directly.
export async function GET(request: Request, { params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { actor } = await loadShell(locale);
  const { db } = await getRuntime();
  try {
    // A past day, such as 31 December; core reads anything else as today.
    const asOf = new URL(request.url).searchParams.get('asOf') ?? undefined;
    const valuation = await stockValuation(actor, db, { asOf });
    // The screen reads the same figures; this download is data taken out.
    await recordDataExport(actor, db, 'stock_valuation');
    const t = await getTranslations({ locale, namespace: 'inventory.valuation.csv' });
    // Spanish Excel: ';' between fields and ',' for decimals.
    const spanish = locale !== 'en';
    const delimiter = spanish ? ';' : ',';
    const number = (value: string) => (spanish ? value.replace('.', ',') : value);
    const header = [
      'branch',
      'warehouse',
      'code',
      'product',
      'unit',
      'onHand',
      'reserved',
      'averageCost',
      'value',
    ].map((key) => t(key as 'branch'));
    const lines = valuation.lines.map((line) => [
      line.branchCode,
      line.warehouseName,
      line.code,
      line.name,
      line.unit ?? '',
      number(line.onHand),
      number(line.reserved),
      number(line.averageCost),
      number(line.value),
    ]);
    const body = toCsv([header, ...lines], delimiter);
    return new Response(body, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${t('filename', { date: valuation.asOf })}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    if (isDomainError(error)) return new Response(null, { status: 404 });
    throw error;
  }
}
