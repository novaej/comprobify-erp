import { SRI_NAMES } from '@comprobify/core';
import { describe, expect, it } from 'vitest';
import es from '../../messages/es.json';

// ADR-071: the API's catalogues and the app's screens read SRI's names from two places; the
// Spanish ones must be the same.
describe("SRI's names", () => {
  it('match the Spanish messages', () => {
    expect(es.sri.documentTypes).toEqual(SRI_NAMES.documentTypes);
    expect(es.sri.idTypes).toEqual(SRI_NAMES.idTypes);
    expect(es.sri.ivaRates).toEqual(SRI_NAMES.ivaRates);
    expect(es.sri.paymentMethods).toEqual(SRI_NAMES.paymentMethods);
  });
});
