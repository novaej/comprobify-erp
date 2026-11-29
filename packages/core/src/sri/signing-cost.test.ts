import { describe, expect, it } from 'vitest';
import { measureSigningCost } from '../testing';

// NFR-PERF-2: measured on demand (`pnpm bench:signing`), not in every run. The figures go in
// ADR-013; `pnpm perf signing` takes the same measure on the droplet.
// eslint-disable-next-line no-restricted-properties -- a switch for this one test, not app config
describe.runIf(process.env.SIGNING_BENCH === '1')('the cost of signing an invoice', () => {
  it('builds, validates and signs invoices of 1, 20 and 200 lines', async () => {
    const report = await measureSigningCost();
    expect(Object.keys(report)).toHaveLength(4);
    console.log(JSON.stringify(report, null, 2));
  }, 120_000);
});
