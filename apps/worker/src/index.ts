import { emailProviderOf, loadWorkerEnv } from '@comprobify/config/env';
import { createLogger, currentLogContext } from '@comprobify/config/logger';
import { sentryOptions } from '@comprobify/config/sentry';
import {
  JOBS_CONNECTIONS,
  createJobs,
  createLogProvider,
  createKeyCipher,
  createMailgunProvider,
  createMockSri,
  createNoEmailProvider,
  createPayphoneGateway,
  createSriClient,
  createWebhookClient,
  receivedSignedXml,
  registerHandlers,
  systemClock,
  withCallLog,
  withEmailLog,
  withRedirect,
  withTestBanner,
} from '@comprobify/core';
import { createDatabase } from '@comprobify/db';
import * as Sentry from '@sentry/node';

const env = loadWorkerEnv();
const logger = createLogger({
  service: 'worker',
  level: env.LOG_LEVEL,
  pretty: env.LOG_FORMAT === 'pretty',
  betterstackSourceToken: env.BETTERSTACK_SOURCE_TOKEN,
  betterstackIngestingHost: env.BETTERSTACK_INGESTING_HOST,
});

// Errors only, scrubbed as the web's are (ADR-008).
if (env.SENTRY_DSN) {
  Sentry.init(sentryOptions(env.SENTRY_DSN, env.APP_ENV, env.SENTRY_RELEASE));
}

// ADR-054: the worker's share of the cluster's connections, pg-boss's part included.
const db = createDatabase({
  connectionString: env.DATABASE_URL,
  logger,
  maxConnections: env.WORKER_DATABASE_CONNECTIONS - JOBS_CONNECTIONS.worker,
});
await db.assertSafeConnection();

// ADR-015. The env allows log only locally and the redirect never in production.
const provider = emailProviderOf(env);
let emailProvider =
  provider === 'mailgun'
    ? createMailgunProvider({
        apiKey: env.MAILGUN_API_KEY!,
        domain: env.MAILGUN_DOMAIN!,
        region: env.MAILGUN_REGION,
        from: env.EMAIL_FROM,
        documentsFrom: env.EMAIL_FROM_DOCUMENTS,
      })
    : provider === 'log'
      ? createLogProvider(logger)
      : createNoEmailProvider();
if (provider === 'none') logger.warn('Email is off: nothing is sent', { event: 'email.off' });
if (env.EMAIL_REDIRECT_TO) {
  emailProvider = withRedirect(emailProvider, env.EMAIL_REDIRECT_TO);
  logger.warn('Every email goes to the test recipient', { event: 'email.redirected' });
}
if (env.APP_ENV !== 'production') emailProvider = withTestBanner(emailProvider, env.APP_ENV);
// One line per email, whatever the layers above did to it (ADR-060).
emailProvider = withCallLog(emailProvider, logger, provider);
// Outermost: a company's email goes in its email log as the app asked for it (ADR-065).
emailProvider = withEmailLog(emailProvider, db, logger);

// ADR-014: the mock answers like SRI; the env refuses it in production.
const sri = env.SRI_MOCK_MODE
  ? createSriClient({
      // Through restarts, as SRI would (ADR-055).
      transport: createMockSri({ recall: (key) => receivedSignedXml(db, key) }).transport,
      logger,
    })
  : createSriClient({
      baseUrls: {
        ...(env.SRI_TEST_URL ? { '1': env.SRI_TEST_URL } : {}),
        ...(env.SRI_PRODUCTION_URL ? { '2': env.SRI_PRODUCTION_URL } : {}),
      },
      timeoutMs: env.SRI_TIMEOUT_MS,
      logger,
    });
if (env.SRI_MOCK_MODE) logger.warn('SRI mock mode: nothing is sent to SRI', { event: 'sri.mock' });

const jobs = createJobs({
  connectionString: env.DATABASE_URL,
  role: 'worker',
  maxConnections: JOBS_CONNECTIONS.worker,
  logger,
  // The job's ids as tags, so an error in Sentry leads to its lines in the logs (ADR-062).
  reportError: (err) => {
    const { traceId, jobId, queue } = currentLogContext();
    Sentry.captureException(err, {
      tags: { trace_id: traceId, job_id: jobId, queue },
    });
  },
});
await jobs.start();
// Before handlers, so a stale schedule can't fire into them on this start.
await jobs.applySchedules();
await registerHandlers(jobs, {
  logger,
  emailProvider,
  identityDb: db.identity,
  db,
  sri,
  keyCipher: createKeyCipher(env.CERT_ENCRYPTION_KEY, env.CERT_ENCRYPTION_KEY_PREVIOUS),
  clock: systemClock,
  issue: {
    appEnv: env.APP_ENV,
    providerRuc: env.OPERATOR_RUC ?? null,
    consumerFinalMaxAmount: env.CONSUMER_FINAL_MAX_AMOUNT,
  },
  billing: { appUrl: env.APP_URL },
  payphone: env.PAYPHONE_TOKEN
    ? createPayphoneGateway({
        token: env.PAYPHONE_TOKEN,
        baseUrl: env.PAYPHONE_API_URL,
        timeoutMs: env.PAYPHONE_CONFIRM_TIMEOUT_MS,
        logger,
      })
    : null,
  webhooks: { client: createWebhookClient({ logger }), disabled: env.WEBHOOKS_DISABLED },
});
logger.info('Worker started', { event: 'worker.started' });

async function shutdown(): Promise<void> {
  await jobs.stop();
  await db.close();
  await Sentry.close(2000);
  logger.info('Worker stopped', { event: 'worker.stopped' });
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void shutdown());
}
