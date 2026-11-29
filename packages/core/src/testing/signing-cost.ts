import { cpus } from 'node:os';
import { parseP12 } from '../certificates';
import { buildFactura, signXml, validateXml } from '../sri';
import { createTestP12 } from './certificates';
import { sampleFactura } from './factura';

// NFR-PERF-2: what one invoice costs us before SRI, by step, averaged over `rounds`. Run by
// `pnpm bench:signing` locally and by `pnpm perf signing` on the droplet; the figures go in ADR-013.
export async function measureSigningCost(rounds = 200): Promise<Record<string, string>> {
  const now = new Date('2026-11-10T15:00:00Z');
  const key = parseP12(
    createTestP12({ notBefore: new Date('2026-01-01'), notAfter: new Date('2027-12-31') }),
    'secret',
    now,
  );
  const base = sampleFactura();
  const line = base.lines[0]!;
  const report: Record<string, string> = { cpu: cpus()[0]?.model ?? 'unknown' };
  for (const size of [1, 20, 200]) {
    const input = { ...base, lines: Array.from({ length: size }, () => line) };
    // Warm-up: the XSD is compiled on first use.
    await validateXml(signXml(buildFactura(input).xml, key, now), '01');
    const time = { build: 0, validate: 0, sign: 0 };
    for (let i = 0; i < rounds; i++) {
      let t = performance.now();
      const { xml } = buildFactura(input);
      time.build += performance.now() - t;
      t = performance.now();
      if (!(await validateXml(xml, '01')).valid) throw new Error('The sample invoice is invalid');
      time.validate += performance.now() - t;
      t = performance.now();
      signXml(xml, key, now);
      time.sign += performance.now() - t;
    }
    const ms = (value: number) => (value / rounds).toFixed(2);
    report[`${size} lines`] =
      `build ${ms(time.build)} ms, XSD ${ms(time.validate)} ms, sign ${ms(time.sign)} ms`;
  }
  return report;
}
