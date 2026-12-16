import { randomUUID } from 'node:crypto';
import {
  accessKey,
  changePlan,
  createOrganization,
  fixedClock,
  importSriInvoice,
  randomNumericCode,
  setBilling,
  sriInvoiceActor,
  type ActorContext,
  type AuthorizationResult,
  type CreatedOrganization,
  type SriClient,
} from '@comprobify/core';
import { testRuc } from '@comprobify/core/testing';
import { and, eq, schema, type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, superAdmin } from './helpers';

// ADR-049: a factura issued with SRI's free system after the previous system was shut down,
// read back from SRI by its access key and kept as history.
describe('a factura issued elsewhere', () => {
  const clock = fixedClock('2026-12-16T15:00:00Z');
  let db: Database;
  let org: CreatedOrganization;
  let ruc: string;
  let email: string;
  let owner: ActorContext;

  const keyFor = (forRuc: string, sequential: number) =>
    accessKey({
      issueDate: '2026-12-01',
      documentType: '01',
      ruc: forRuc,
      ambiente: '2',
      series: '001001',
      sequential,
      numericCode: randomNumericCode(),
    });
  const xmlFor = (key: string, sequential: number) =>
    `<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="2.1.0"><infoTributaria><ambiente>2</ambiente><tipoEmision>1</tipoEmision><razonSocial>OPERADOR S.A.</razonSocial><ruc>${ruc}</ruc><claveAcceso>${key}</claveAcceso><codDoc>01</codDoc><estab>001</estab><ptoEmi>001</ptoEmi><secuencial>${String(sequential).padStart(9, '0')}</secuencial><dirMatriz>Quito</dirMatriz></infoTributaria><infoFactura><fechaEmision>01/12/2026</fechaEmision><obligadoContabilidad>NO</obligadoContabilidad><tipoIdentificacionComprador>08</tipoIdentificacionComprador><razonSocialComprador>Cliente del Exterior LLC</razonSocialComprador><identificacionComprador>${randomUUID().slice(0, 13)}</identificacionComprador><direccionComprador>Miami</direccionComprador><totalSinImpuestos>2500.00</totalSinImpuestos><totalDescuento>0.00</totalDescuento><totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>0</codigoPorcentaje><baseImponible>2500.00</baseImponible><valor>0.00</valor></totalImpuesto></totalConImpuestos><propina>0.00</propina><importeTotal>2500.00</importeTotal><moneda>DOLAR</moneda><pagos><pago><formaPago>20</formaPago><total>2500.00</total></pago></pagos></infoFactura><detalles><detalle><codigoPrincipal>0001</codigoPrincipal><descripcion>Servicios profesionales</descripcion><cantidad>1.000000</cantidad><precioUnitario>2500.000000</precioUnitario><descuento>0.00</descuento><precioTotalSinImpuesto>2500.00</precioTotalSinImpuesto><impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>0</codigoPorcentaje><tarifa>0</tarifa><baseImponible>2500.00</baseImponible><valor>0.00</valor></impuesto></impuestos></detalle></detalles><infoAdicional><campoAdicional nombre="Email">Cliente@Example.com</campoAdicional></infoAdicional></factura>`;

  // SRI's authorization answer, as the client reads it.
  const sriAnswering = (
    answer: (key: string) => AuthorizationResult,
  ): Pick<SriClient, 'authorization'> => ({
    authorization: (key) =>
      Promise.resolve({
        ...answer(key),
        httpStatus: 200,
        durationMs: 1,
        source: 'mock',
        host: 'test',
      }),
  });
  const authorizing = (sequential: number) =>
    sriAnswering((key) => ({
      status: 'AUTHORIZED',
      authorizationNumber: key,
      authorizedAt: new Date('2026-12-02T04:40:48Z'),
      authorizationXml: xmlFor(key, sequential),
      messages: [],
      raw: '<RespuestaAutorizacionComprobante/>',
    }));
  const failure = async (action: Promise<unknown>) => {
    try {
      await action;
    } catch (error) {
      return (error as { message?: string }).message ?? String(error);
    }
    return 'it did not fail';
  };
  const nextInvoice = async () => {
    const [row] = await db.withTenant({ tenantId: org.realTenantId }, ({ db: tx }) =>
      tx
        .select({ next: schema.documentSequences.nextValue })
        .from(schema.documentSequences)
        .where(
          and(
            eq(schema.documentSequences.tenantId, org.realTenantId),
            eq(schema.documentSequences.documentType, '01'),
          ),
        ),
    );
    return Number(row?.next);
  };

  beforeAll(async () => {
    db = appDatabase();
    email = `si.${randomUUID()}@example.com`;
    const [user] = await db.identity
      .insert(schema.users)
      .values({ name: 'Owner', email, emailVerified: true })
      .returning({ id: schema.users.id });
    ruc = testRuc();
    org = await createOrganization(db, {
      ownerUserId: user!.id,
      ruc,
      legalName: 'Operador S.A.',
      tradeName: null,
      mainAddress: 'Quito',
      branch: { code: '001', name: 'Matriz', address: null },
      issuePointCode: '001',
    });
    // The operator's own company: Empresa as Cortesía, with receivables.
    const operator = await superAdmin(db);
    await setBilling(operator, db, {
      realTenantId: org.realTenantId,
      complimentary: true,
      reason: 'test',
    });
    await changePlan(operator, db, { realTenantId: org.realTenantId, planKey: 'ENTERPRISE' });
    owner = await sriInvoiceActor(db, { ruc, email: email.toUpperCase(), clock });
  });

  afterAll(() => db.close());

  it('keeps it as authorized history, with its client, its payment and the next number past it', async () => {
    const key = keyFor(ruc, 37);
    const result = await importSriInvoice(owner, db, authorizing(37), {
      accessKey: key,
      markCollected: true,
    });
    expect(result).toMatchObject({
      number: '001-001-000000037',
      issueDate: '2026-12-01',
      total: '2500.00',
      clientCreated: true,
      collected: true,
      nextInvoice: 38,
    });
    const [document] = await db.withTenant({ tenantId: org.realTenantId }, ({ db: tx }) =>
      tx.select().from(schema.documents).where(eq(schema.documents.id, result.documentId)),
    );
    expect(document).toMatchObject({
      status: 'AUTHORIZED',
      sequential: 37,
      ambiente: '2',
      authorizationNumber: key,
      buyerEmail: 'cliente@example.com',
    });
    expect(document?.clientId).not.toBeNull();
    expect(await nextInvoice()).toBe(38);

    // Twice is refused, and nothing changes.
    expect(
      await failure(
        importSriInvoice(owner, db, authorizing(37), { accessKey: key, markCollected: true }),
      ),
    ).toBe('That factura is already here');
  });

  it('leaves the next number alone when it is already past', async () => {
    const result = await importSriInvoice(owner, db, authorizing(20), {
      accessKey: keyFor(ruc, 20),
      markCollected: false,
    });
    expect(result).toMatchObject({ collected: false, nextInvoice: null });
    expect(await nextInvoice()).toBe(38);
  });

  it('refuses another company’s factura, a wrong key, and one SRI does not hold as authorized', async () => {
    expect(
      await failure(
        importSriInvoice(owner, db, authorizing(40), {
          accessKey: keyFor(testRuc(), 40),
          markCollected: true,
        }),
      ),
    ).toBe('The factura belongs to another RUC');
    const key = keyFor(ruc, 41);
    const wrong = `${key.slice(0, 48)}${(Number(key[48]) + 1) % 10}`;
    expect(
      await failure(
        importSriInvoice(owner, db, authorizing(41), { accessKey: wrong, markCollected: true }),
      ),
    ).toBe('The access key’s check digit is wrong');
    const notAuthorized = sriAnswering(() => ({ status: 'NOT_AUTHORIZED', messages: [], raw: '' }));
    expect(
      await failure(
        importSriInvoice(owner, db, notAuthorized, { accessKey: key, markCollected: true }),
      ),
    ).toBe('SRI doesn’t hold it as authorized (NOT_AUTHORIZED)');
  });
});
