// Operator only, on staging (ADR-053): the Milestone 10 load test. docs/guides/load-test.md is the
// procedure. It refuses production and a real SRI (perfEnvSchema).
// Usage: pnpm perf seed --super-admin <email> [--documents 50000]
//        pnpm perf pages [--users 20] [--minutes 5]
//        pnpm perf bulk [--items 10000]
//        pnpm perf signing
import { createHmac } from 'node:crypto';
import { parseArgs } from 'node:util';
import { loadPerfEnv } from '@comprobify/config/env';
import { createLogger } from '@comprobify/config/logger';
import {
  companySettings,
  createAuth,
  createClient,
  createInvoice,
  createJobs,
  createKeyCipher,
  createProduct,
  createVerifiedUser,
  getBatch,
  isDomainError,
  listOrganizations,
  onboardOrganization,
  notificationPreferences,
  resolveActor,
  setNotificationPreference,
  resolvePlatformActor,
  setActiveTenant,
  setOverride,
  startCsvBatch,
  systemClock,
  type ActorContext,
  type IssueDeps,
  type Jobs,
} from '@comprobify/core';
import { createTestP12, measureSigningCost, testRuc } from '@comprobify/core/testing';
import { createDatabase, eq, schema, type Database } from '@comprobify/db';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'super-admin': { type: 'string' },
    documents: { type: 'string', default: '50000' },
    users: { type: 'string', default: '20' },
    minutes: { type: 'string', default: '5' },
    items: { type: 'string', default: '10000' },
  },
});
const command = positionals[0];
if (!['seed', 'pages', 'bulk', 'signing'].includes(command ?? '')) {
  console.error('Usage: pnpm perf <seed --super-admin <email> | pages | bulk | signing>');
  process.exit(1);
}

const env = loadPerfEnv();
const logger = createLogger({ service: 'perf', level: 'warn' });
const keyCipher = createKeyCipher(env.CERT_ENCRYPTION_KEY, env.CERT_ENCRYPTION_KEY_PREVIOUS);

// The load test's own account and companies. Their names find them again on a later run.
const LOAD_EMAIL = 'carga@example.com';
const BIG = 'Carga Grande S.A.';
const SMALL = 'Carga Pequeña S.A.';
const FEATURES = [
  'CATALOG',
  'CLIENTS',
  'RECEIVABLES',
  'BULK_INVOICING',
  'REPORTS_BASIC',
  'REPORTS_ADVANCED',
];
// Derived from AUTH_SECRET, so a later run signs in again and nothing is printed or stored.
const password = createHmac('sha256', env.AUTH_SECRET).update('perf:load-user').digest('hex');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const percentile = (values: number[], share: number) =>
  values.length === 0
    ? NaN
    : [...values].sort((a, b) => a - b)[Math.ceil(values.length * share) - 1]!;
const round = (value: number) => Math.round(value);
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

const auth = (db: Database) =>
  createAuth({
    db: db.identity,
    secret: env.AUTH_SECRET,
    appUrl: env.APP_URL,
    emails: { verification: () => Promise.resolve(), passwordReset: () => Promise.resolve() },
  });

type Company = { real: string; twin: string };
type Setup = {
  userId: string;
  big: ActorContext;
  small: ActorContext;
  bigPoint: string;
  smallPoint: string;
};

async function loadUser(db: Database): Promise<string | null> {
  const [user] = await db.identity
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, LOAD_EMAIL));
  return user?.id ?? null;
}

async function companies(db: Database, userId: string): Promise<Map<string, Company>> {
  const found = new Map<string, Company>();
  for (const entry of await listOrganizations(db, userId))
    if (entry.twinTenantId)
      found.set(entry.name, { real: entry.realTenantId, twin: entry.twinTenantId });
  return found;
}

// Everything happens in the test copies: no quota, and ambiente 1 even if the mock were off.
async function setup(db: Database): Promise<Setup> {
  const userId = await loadUser(db);
  const found = userId ? await companies(db, userId) : new Map<string, Company>();
  const big = found.get(BIG);
  const small = found.get(SMALL);
  if (!userId || !big || !small) throw new Error('Run `perf seed` first');
  const actor = (tenantId: string) => resolveActor(db, { userId, tenantId, clock: systemClock });
  const point = async (ctx: ActorContext) =>
    (await companySettings(ctx, db)).branches[0]!.issuePoints[0]!.id;
  const bigActor = await actor(big.twin);
  const smallActor = await actor(small.twin);
  return {
    userId,
    big: bigActor,
    small: smallActor,
    bigPoint: await point(bigActor),
    smallPoint: await point(smallActor),
  };
}

const issueDeps = (jobs: Jobs): IssueDeps => ({
  jobs,
  keyCipher,
  appEnv: env.APP_ENV,
  providerRuc: env.OPERATOR_RUC ?? null,
  consumerFinalMaxAmount: env.CONSUMER_FINAL_MAX_AMOUNT,
});

const clientId = (n: number) => `PERF${String(n).padStart(6, '0')}`;
const productCode = (n: number) => `PERF-${String(n).padStart(4, '0')}`;
const CLIENTS = 2000;
const PRODUCTS = 500;

// One to five services at $10, 15 % IVA: the total is $11.50 a line.
function invoiceFor(issuePointId: string, clients: string[]) {
  const count = 1 + Math.floor(Math.random() * 5);
  const lines = Array.from({ length: count }, () => {
    const n = Math.floor(Math.random() * PRODUCTS);
    return {
      code: productCode(n),
      name: `Servicio ${n}`,
      quantity: '1',
      unitPrice: '10',
      ivaRateCode: '4',
    };
  });
  return {
    issuePointId,
    clientId: pick(clients),
    lines,
    payments: [{ method: '01' as const, amount: (count * 11.5).toFixed(2) }],
  };
}

async function clientIds(db: Database, ctx: ActorContext): Promise<string[]> {
  const rows = await db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
    tx.select({ id: schema.clients.id }).from(schema.clients),
  );
  return rows.map((row) => row.id);
}

async function documentCount(db: Database, ctx: ActorContext): Promise<number> {
  const { rows } = await db.withTenant({ tenantId: ctx.tenantId }, ({ executeSql }) =>
    executeSql<{ n: number }>('SELECT count(*)::int AS n FROM documents'),
  );
  return rows[0]!.n;
}

// Invoices the worker hasn't sent yet: its backlog, which would skew a timing. One SRI has
// received but not yet authorized waits on SRI's own calendar, and doesn't count.
async function unsent(db: Database, ctx: ActorContext): Promise<number> {
  const { rows } = await db.withTenant({ tenantId: ctx.tenantId }, ({ executeSql }) =>
    executeSql<{ n: number }>(
      `SELECT count(*)::int AS n FROM documents WHERE status IN ('SIGNED', 'PENDING_SEND')`,
    ),
  );
  return rows[0]!.n;
}

async function seed(db: Database, jobs: Jobs): Promise<void> {
  if (!values['super-admin']) throw new Error('--super-admin <email> is required');
  const [admin] = await db.identity
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(eq(schema.users.email, values['super-admin'].trim().toLowerCase()));
  if (!admin) throw new Error(`No account for ${values['super-admin']}`);
  const platform = await resolvePlatformActor(db.identity, {
    userId: admin.id,
    clock: systemClock,
  });

  const userId =
    (await loadUser(db)) ??
    (
      await createVerifiedUser(auth(db), {
        name: 'Prueba de carga',
        email: LOAD_EMAIL,
        password,
        locale: 'es',
      })
    ).id;
  const found = await companies(db, userId);
  for (const name of [BIG, SMALL]) {
    if (found.has(name)) continue;
    const ruc = testRuc();
    const created = await onboardOrganization(
      db,
      {
        ownerUserId: userId,
        ruc,
        legalName: name,
        tradeName: null,
        mainAddress: 'Quito',
        requiredAccounting: false,
        branch: { code: '001', name: 'Matriz', address: 'Quito' },
        issuePointCode: '001',
        certificate: {
          file: createTestP12({
            ruc,
            notBefore: new Date('2020-01-01'),
            notAfter: new Date('2040-12-31'),
          }),
          password: 'secret',
        },
        logo: null,
      },
      { keyCipher, clock: systemClock },
    );
    for (const featureKey of FEATURES)
      await setOverride(platform, db, {
        realTenantId: created.realTenantId,
        featureKey,
        effect: 'GRANT',
        limitValue: null,
        reason: 'Prueba de carga (ADR-053)',
      });
    console.log(`Created ${name}`);
  }

  const { big, small, bigPoint } = await setup(db);
  // The load makes notices by the thousand: in the app only, never an email (ADR-055).
  for (const ctx of [big, small])
    for (const row of await notificationPreferences(ctx, db))
      for (const { channel, enabled, locked } of row.channels)
        if (channel === 'EMAIL' && enabled && !locked)
          await setNotificationPreference(ctx, db, { type: row.type, channel, enabled: false });
  for (const ctx of [big, small]) {
    const have = new Set(
      (
        await db.withTenant({ tenantId: ctx.tenantId }, ({ db: tx }) =>
          tx.select({ code: schema.products.code }).from(schema.products),
        )
      ).map((row) => row.code),
    );
    for (let n = 0; n < PRODUCTS; n++)
      if (!have.has(productCode(n)))
        await createProduct(ctx, db, {
          code: productCode(n),
          name: `Servicio ${n}`,
          kind: 'SERVICE',
          price: '10',
          cost: null,
          ivaRateCode: '4',
          tracksStock: false,
        });
    const clients = await clientIds(db, ctx);
    for (let n = clients.length; n < CLIENTS; n++)
      await createClient(ctx, db, {
        idType: '06',
        identification: clientId(n),
        name: `Cliente de carga ${n}`,
        emails: [],
      });
  }
  console.log(`Products and clients: ${PRODUCTS} and ${CLIENTS} in each company`);

  // The history the lists are read against. Resumable: it counts what is there first.
  const target = Number(values.documents);
  const clients = await clientIds(db, big);
  const deps = issueDeps(jobs);
  let made = await documentCount(db, big);
  const startedAt = performance.now();
  const startedWith = made;
  while (made < target) {
    await createInvoice(big, db, invoiceFor(bigPoint, clients), deps);
    made++;
    if (made % 1000 === 0) {
      const rate = (made - startedWith) / ((performance.now() - startedAt) / 1000);
      console.log(`${made} of ${target} invoices, ${rate.toFixed(1)} a second`);
    }
  }
  console.log(`Seeded: ${made} invoices in ${BIG}; the worker sends them, and perf pages waits.`);
}

// What the session cookie says, as Better Auth wrote it, for the web to read back.
async function signIn(db: Database, setupData: Setup): Promise<string> {
  const { headers } = await auth(db).api.signInEmail({
    body: { email: LOAD_EMAIL, password },
    returnHeaders: true,
  });
  const cookies = headers.getSetCookie().map((line) => line.split(';')[0]!);
  const session = cookies.find((cookie) => cookie.includes('session_token='));
  if (!session) throw new Error('Signing in gave no session cookie');
  const token = decodeURIComponent(session.split('=')[1]!).split('.')[0]!;
  const [row] = await db.identity
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token));
  await setActiveTenant(db.identity, {
    sessionId: row!.id,
    userId: setupData.userId,
    tenantId: setupData.big.tenantId,
  });
  return cookies.join('; ');
}

async function waitForWorker(db: Database, ctx: ActorContext): Promise<void> {
  for (;;) {
    const left = await unsent(db, ctx);
    if (left === 0) return;
    console.log(`Waiting for the worker: ${left} invoices still to send`);
    await sleep(30_000);
  }
}

// NFR-PERF-1: list and detail pages under concurrent users, and invoices created beside them.
async function pages(db: Database, jobs: Jobs): Promise<void> {
  const data = await setup(db);
  await waitForWorker(db, data.big);
  const cookie = await signIn(db, data);
  const { rows } = await db.withTenant({ tenantId: data.big.tenantId }, ({ executeSql }) =>
    executeSql<{ id: string }>('SELECT id FROM documents ORDER BY random() LIMIT 200'),
  );
  const documentIds = rows.map((row) => row.id);
  const targets: { name: string; path: () => string }[] = [
    { name: 'dashboard', path: () => '/es/dashboard' },
    { name: 'documents', path: () => '/es/documents' },
    {
      name: 'documents search',
      path: () => `/es/documents?q=${Math.floor(Math.random() * CLIENTS)}`,
    },
    { name: 'document', path: () => `/es/documents/${pick(documentIds)}` },
    { name: 'clients', path: () => '/es/clients' },
    {
      name: 'clients search',
      path: () => `/es/clients?q=carga%20${Math.floor(Math.random() * CLIENTS)}`,
    },
    { name: 'products', path: () => '/es/products' },
    { name: 'receivables', path: () => '/es/receivables' },
    { name: 'sales report', path: () => '/es/reports/sales' },
  ];

  // A signed-out answer would time the login page instead: stop at once.
  const probe = await fetch(new URL('/es/documents', env.PERF_WEB_URL), {
    headers: { cookie },
    redirect: 'manual',
  });
  if (probe.status !== 200) throw new Error(`The documents page answered ${probe.status}`);

  // Each page once first: Next loads a route's code on its first request, which no user waits
  // for twice.
  for (const target of targets)
    await (
      await fetch(new URL(target.path(), env.PERF_WEB_URL), { headers: { cookie } })
    ).arrayBuffer();

  const timings = new Map<string, number[]>(targets.map((target) => [target.name, []]));
  const failures = new Map<string, number>();
  const invoices: number[] = [];
  const until = Date.now() + Number(values.minutes) * 60_000;

  const user = async () => {
    while (Date.now() < until) {
      const target = pick(targets);
      const started = performance.now();
      const response = await fetch(new URL(target.path(), env.PERF_WEB_URL), {
        headers: { cookie },
        redirect: 'manual',
      });
      await response.arrayBuffer();
      const elapsed = performance.now() - started;
      if (response.status === 200) timings.get(target.name)!.push(elapsed);
      else failures.set(target.name, (failures.get(target.name) ?? 0) + 1);
      // A person reads the page before the next click.
      await sleep(500 + Math.random() * 1000);
    }
  };
  // One invoice every two seconds, as the web's server action would make it.
  const issuer = async () => {
    const clients = await clientIds(db, data.big);
    const deps = issueDeps(jobs);
    while (Date.now() < until) {
      const started = performance.now();
      await createInvoice(data.big, db, invoiceFor(data.bigPoint, clients), deps);
      invoices.push(performance.now() - started);
      await sleep(2000);
    }
  };
  console.log(`${values.users} users for ${values.minutes} minutes against ${env.PERF_WEB_URL}`);
  await Promise.all([...Array.from({ length: Number(values.users) }, user), issuer()]);

  const table = targets.map((target) => {
    const list = timings.get(target.name)!;
    return {
      page: target.name,
      requests: list.length,
      failed: failures.get(target.name) ?? 0,
      p50: round(percentile(list, 0.5)),
      p95: round(percentile(list, 0.95)),
      max: round(Math.max(...list)),
    };
  });
  console.table(table);
  const all = [...timings.values()].flat();
  const results = {
    documents: await documentCount(db, data.big),
    users: Number(values.users),
    minutes: Number(values.minutes),
    pageP95Ms: round(percentile(all, 0.95)),
    worstPageP95Ms: Math.max(...table.map((row) => row.p95)),
    invoiceP50Ms: round(percentile(invoices, 0.5)),
    invoiceP95Ms: round(percentile(invoices, 0.95)),
    invoices: invoices.length,
  };
  console.log(`PERF PAGES RESULTS ${JSON.stringify(results, null, 2)}`);
  const pass = results.worstPageP95Ms < 300 && results.invoiceP95Ms < 800;
  console.log(pass ? 'NFR-PERF-1: met' : 'NFR-PERF-1: NOT met');
  if (!pass) process.exitCode = 1;
}

// Twenty single invoices in the small company, one a second, each timed until SRI authorized it.
async function singles(db: Database, jobs: Jobs, data: Setup): Promise<number[]> {
  const clients = await clientIds(db, data.small);
  const deps = issueDeps(jobs);
  const created: { id: string; started: number }[] = [];
  for (let i = 0; i < 20; i++) {
    const document = await createInvoice(
      data.small,
      db,
      invoiceFor(data.smallPoint, clients),
      deps,
    );
    created.push({ id: document.id, started: performance.now() });
    await sleep(1000);
  }
  const latencies = new Map<string, number>();
  const limit = Date.now() + 10 * 60_000;
  while (latencies.size < created.length) {
    if (Date.now() > limit) throw new Error('The single invoices took over 10 minutes');
    const { rows } = await db.withTenant({ tenantId: data.small.tenantId }, ({ executeSql }) =>
      executeSql<{ id: string }>(
        `SELECT id FROM documents WHERE status = 'AUTHORIZED' AND id = ANY($1)`,
        [created.map((entry) => entry.id)],
      ),
    );
    const seen = performance.now();
    for (const row of rows)
      if (!latencies.has(row.id))
        latencies.set(row.id, seen - created.find((entry) => entry.id === row.id)!.started);
    await sleep(250);
  }
  return [...latencies.values()];
}

// NFR-PERF-3: a batch of 10,000 in one company beside another company's single invoices.
async function bulk(db: Database, jobs: Jobs): Promise<void> {
  const data = await setup(db);
  const items = Number(values.items);
  await waitForWorker(db, data.big);
  await waitForWorker(db, data.small);

  console.log('Single invoices with nothing else running…');
  const alone = await singles(db, jobs, data);

  const header = 'reference;client;product;quantity;unit_price';
  const rows = Array.from(
    { length: items },
    (_, i) => `${i + 1};${clientId(i % CLIENTS)};${productCode(i % PRODUCTS)};1;10`,
  );
  const started = await startCsvBatch(
    data.big,
    db,
    {
      text: [header, ...rows].join('\n'),
      issuePointId: data.bigPoint,
      payment: { method: '01' },
    },
    { jobs, consumerFinalMaxAmount: env.CONSUMER_FINAL_MAX_AMOUNT },
  );
  if (!started.batch)
    throw new Error(`The batch was refused: ${JSON.stringify(started.problems.slice(0, 5))}`);
  const batchId = started.batch.id;
  const startedAt = performance.now();
  console.log(`Batch of ${items} started; waiting for it to fill its room…`);
  for (;;) {
    const { counts } = await getBatch(data.big, db, batchId, { limit: 1 });
    if (counts.SENT + counts.AUTHORIZED >= Math.min(50, items / 4)) break;
    await sleep(2000);
  }

  console.log('Single invoices beside the batch…');
  const beside = await singles(db, jobs, data);

  for (;;) {
    const batch = await getBatch(data.big, db, batchId, { limit: 1 });
    const minutes = ((performance.now() - startedAt) / 60_000).toFixed(0);
    console.log(`${minutes} min: ${JSON.stringify(batch.counts)}`);
    if (batch.status === 'COMPLETED') break;
    await sleep(60_000);
  }
  const seconds = (performance.now() - startedAt) / 1000;
  const done = await getBatch(data.big, db, batchId, { limit: 1 });
  const p95 = { alone: percentile(alone, 0.95), beside: percentile(beside, 0.95) };
  const results = {
    items,
    authorized: done.counts.AUTHORIZED,
    failed: done.counts.FAILED,
    batchMinutes: round(seconds / 60),
    invoicesPerSecond: Number((done.counts.AUTHORIZED / seconds).toFixed(2)),
    p50AloneMs: round(percentile(alone, 0.5)),
    p50BesideMs: round(percentile(beside, 0.5)),
    p95AloneMs: round(p95.alone),
    p95BesideMs: round(p95.beside),
    p95Ratio: Number((p95.beside / p95.alone).toFixed(2)),
  };
  console.log(`PERF BULK RESULTS ${JSON.stringify(results, null, 2)}`);
  const pass = results.p95Ratio <= 2 && done.counts.FAILED === 0;
  console.log(pass ? 'NFR-PERF-3: met' : 'NFR-PERF-3: NOT met');
  if (!pass) process.exitCode = 1;
}

if (command === 'signing') {
  console.log(JSON.stringify(await measureSigningCost(), null, 2));
} else {
  // ADR-054: 4 of the cluster's spare connections; its users go through the web's pool.
  const db = createDatabase({ connectionString: env.DATABASE_URL, logger, maxConnections: 3 });
  const jobs = createJobs({
    connectionString: env.DATABASE_URL,
    role: 'web',
    maxConnections: 1,
    logger,
  });
  try {
    await db.assertSafeConnection();
    await jobs.start();
    if (command === 'seed') await seed(db, jobs);
    else if (command === 'pages') await pages(db, jobs);
    else await bulk(db, jobs);
  } catch (error) {
    console.error(
      isDomainError(error)
        ? `${error.code}: ${error.message}`
        : error instanceof Error
          ? error.message
          : String(error),
    );
    process.exitCode = 1;
  } finally {
    await jobs.stop();
    await db.close();
  }
}
