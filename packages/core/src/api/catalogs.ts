import { z } from 'zod';
import { DomainError } from '../kernel';
import {
  SRI_DOCUMENT_TYPES,
  SRI_ID_TYPES,
  SRI_IVA_RATES,
  SRI_NAMES,
  SRI_PAYMENT_METHODS,
} from '../sri';

// ADR-071: SRI's codes a document is written in, with their names in Spanish, as SRI's tables
// give them. The same for every company.

export const CATALOGS = ['tax-rates', 'payment-methods', 'id-types', 'document-types'] as const;
export type CatalogName = (typeof CATALOGS)[number];

export const catalogEntrySchema = z.object({
  code: z.string(),
  name: z.string(),
  // Tax rates only: the percent, and whether a new line may use it today (ADR-012).
  percent: z.string().optional(),
  selectable: z.boolean().optional(),
});
export const catalogSchema = z.object({ data: z.array(catalogEntrySchema) });
export type ApiCatalog = z.infer<typeof catalogSchema>;

export function apiCatalog(name: string): ApiCatalog {
  switch (name as CatalogName) {
    case 'tax-rates':
      return {
        data: SRI_IVA_RATES.map((rate) => ({
          code: rate.code,
          name: SRI_NAMES.ivaRates[rate.code],
          percent: rate.percent,
          selectable: rate.selectable,
        })),
      };
    case 'payment-methods':
      return {
        data: SRI_PAYMENT_METHODS.map((code) => ({ code, name: SRI_NAMES.paymentMethods[code] })),
      };
    case 'id-types':
      return { data: SRI_ID_TYPES.map((code) => ({ code, name: SRI_NAMES.idTypes[code] })) };
    case 'document-types':
      return {
        data: SRI_DOCUMENT_TYPES.map((code) => ({ code, name: SRI_NAMES.documentTypes[code] })),
      };
    default:
      throw new DomainError('NOT_FOUND', `No catalog named ${name}`);
  }
}
