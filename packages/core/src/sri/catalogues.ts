import {
  CONSUMER_FINAL_ID,
  SRI_DOCUMENT_TYPES,
  SRI_ID_TYPES,
  SRI_IVA_RATES,
  SRI_PAYMENT_METHODS,
  SRI_TAX_CODES,
  SRI_TERM_UNITS,
} from '@comprobify/db';
import { Dec } from '../kernel';

export {
  CONSUMER_FINAL_ID,
  SRI_DOCUMENT_TYPES,
  SRI_ID_TYPES,
  SRI_IVA_RATES,
  SRI_PAYMENT_METHODS,
  SRI_TAX_CODES,
  SRI_TERM_UNITS,
};

export type SriDocumentType = (typeof SRI_DOCUMENT_TYPES)[number];
export type SriIdType = (typeof SRI_ID_TYPES)[number];
export type IvaRateCode = (typeof SRI_IVA_RATES)[number]['code'];
export type PaymentMethod = (typeof SRI_PAYMENT_METHODS)[number];

// SRI's names in Spanish, as its tables give them: what the API's catalogues answer (ADR-071).
// The app's message files hold them in each language; a test keeps the Spanish ones equal.
export const SRI_NAMES = {
  documentTypes: {
    '01': 'Factura',
    '03': 'Liquidación de compra',
    '04': 'Nota de crédito',
    '05': 'Nota de débito',
    '06': 'Guía de remisión',
    '07': 'Comprobante de retención',
  },
  idTypes: {
    '04': 'RUC',
    '05': 'Cédula',
    '06': 'Pasaporte',
    '07': 'Consumidor final',
    '08': 'Identificación del exterior',
  },
  ivaRates: {
    '0': 'IVA 0%',
    '2': 'IVA 12% (histórico)',
    '3': 'IVA 14% (histórico)',
    '4': 'IVA 15%',
    '5': 'IVA 5%',
    '6': 'No objeto de IVA',
    '7': 'Exento de IVA',
    '8': 'IVA diferenciado',
    '10': 'IVA 13%',
  },
  paymentMethods: {
    '01': 'Sin utilización del sistema financiero',
    '15': 'Compensación de deudas',
    '16': 'Tarjeta de débito',
    '17': 'Dinero electrónico',
    '18': 'Tarjeta prepago',
    '19': 'Tarjeta de crédito',
    '20': 'Otros con utilización del sistema financiero',
    '21': 'Endoso de títulos',
  },
} as const satisfies Record<string, Record<string, string>>;

export const IVA_TAX_CODE = '2';
export const CONSUMER_FINAL_ID_TYPE = '07';

// The rates a product can carry today (ADR-012).
export const SELECTABLE_IVA_RATES = SRI_IVA_RATES.filter((rate) => rate.selectable).map(
  (rate) => rate.code,
);

export function ivaPercent(code: string): Dec {
  const rate = SRI_IVA_RATES.find((row) => row.code === code);
  if (!rate) throw new Error(`Unknown IVA rate code ${code}`);
  return new Dec(rate.percent);
}
