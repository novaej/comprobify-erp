import { currentLogContext, withLogContext, type Logger } from '@comprobify/config/logger';
import type { Tx } from '@comprobify/db';
import { PgBoss, type ConstructorOptions } from 'pg-boss';
import {
  queues,
  schedules,
  type QueueDefinition,
  type QueueName,
  type QueuePayload,
} from './registry';

const SCHEMA = 'pgboss';

export type JobHandler<Name extends QueueName> = (job: {
  id: string;
  data: QueuePayload<Name>;
}) => Promise<void>;

// A job that runs later, such as the next try on the SRI calendar (FR-DOC-4).
export type EnqueueOptions = { startAfter?: Date };

export type Jobs = {
  boss: PgBoss;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  enqueue: <Name extends QueueName>(
    tx: Tx,
    queue: Name,
    data: QueuePayload<Name>,
    options?: EnqueueOptions,
  ) => Promise<string | null>;
  // Only where a library owns the write, so no transaction of ours exists: Better
  // Auth's verification and reset emails (ADR-009). The user can ask again.
  enqueueWithoutTransaction: <Name extends QueueName>(
    queue: Name,
    data: QueuePayload<Name>,
  ) => Promise<string | null>;
  work: <Name extends QueueName>(queue: Name, handler: JobHandler<Name>) => Promise<void>;
  applySchedules: () => Promise<void>;
};

export type JobsOptions = {
  connectionString: string;
  // Web only sends; the worker owns handlers, cron and maintenance (ADR-005).
  role: 'web' | 'worker';
  // pg-boss's own pool, part of the process's connection budget (ADR-054); pg's 10 when unset.
  maxConnections?: number;
  logger: Logger;
  // Sentry, injected so core stays vendor-free.
  reportError?: (err: unknown) => void;
  // The web's request id when a request queues a job, so its trace follows (ADR-062).
  requestTrace?: () => Promise<string | undefined>;
};

// Beside the payload, never in it: the handler's schema drops it, so no queue's shape changes.
const TRACE_KEY = '_trace';

// ADR-005: each worker fetches one job, then waits pg-boss's 2 s poll, which capped a queue at
// 2.5 jobs a second whatever the handlers cost. With a backlog it fetches again at once instead.
const STATS_SECONDS = 10;
const BURST_WHEN_READY_EXCEEDS = 1;

function bossOptions({ connectionString, role, maxConnections }: JobsOptions): ConstructorOptions {
  const worker = role === 'worker';
  return {
    connectionString,
    ...(maxConnections ? { max: maxConnections } : {}),
    schema: SCHEMA,
    // The app role has no DDL rights (NFR-SEC-4), and REINDEX needs table ownership.
    migrate: false,
    createSchema: false,
    reindex: false,
    schedule: worker,
    supervise: worker,
    // The backlog the workers' burst reads (below): counted by the supervisor's pass and cached,
    // both often enough to react in seconds rather than pg-boss's minute.
    ...(worker
      ? {
          monitorIntervalSeconds: STATS_SECONDS,
          superviseIntervalSeconds: STATS_SECONDS,
          queueCacheIntervalSeconds: STATS_SECONDS,
        }
      : {}),
  };
}

export function createJobs(options: JobsOptions): Jobs {
  const { logger, reportError, requestTrace } = options;
  // Inside a job, its trace; in a web request, the request's id; else none, and the job's own
  // id starts one when it runs.
  const traced = async (data: object): Promise<object> => {
    const traceId = currentLogContext().traceId ?? (await requestTrace?.());
    return traceId ? { ...data, [TRACE_KEY]: traceId } : data;
  };
  const boss = new PgBoss(bossOptions(options));
  boss.on('error', (err) => {
    logger.error('Job queue error', { event: 'jobs.error', err });
    reportError?.(err);
  });
  // Bloated indexes, slow queries, vacuum falling behind: logged so they're seen; the next deploy
  // rebuilds bloated indexes (ADR-005). The message only, not the data pg-boss attaches.
  boss.on('warning', ({ message }) => {
    logger.warn(message, { event: 'jobs.warning' });
  });

  return {
    boss,
    start: async () => {
      await boss.start();
    },
    stop: () => boss.stop(),

    // The tx is the point: no commit, no job.
    enqueue: async (tx, queue, data, options = {}) =>
      boss.send(queue, await traced(queues[queue].payload.parse(data)), {
        db: tx,
        ...(options.startAfter ? { startAfter: options.startAfter } : {}),
      }),
    enqueueWithoutTransaction: async (queue, data) =>
      boss.send(queue, await traced(queues[queue].payload.parse(data))),

    work: async <Name extends QueueName>(queue: Name, handler: JobHandler<Name>) => {
      const { payload, concurrency } = queues[queue];
      const options = {
        localConcurrency: concurrency,
        burstWhenReadyExceeds: BURST_WHEN_READY_EXCEEDS,
      };
      await boss.work(queue, options, async (jobs) => {
        for (const job of jobs) {
          const raw = (job.data ?? {}) as Record<string, unknown>;
          const context = {
            traceId: typeof raw[TRACE_KEY] === 'string' ? raw[TRACE_KEY] : job.id,
            jobId: job.id,
            queue,
            ...(typeof raw.tenantId === 'string' ? { tenantId: raw.tenantId } : {}),
          };
          // Every line the handler writes, and every job it queues, carries these (ADR-062).
          await withLogContext(context, async () => {
            try {
              await handler({ id: job.id, data: payload.parse(job.data) as QueuePayload<Name> });
            } catch (err) {
              // pg-boss only stores this on the job; rethrown so it retries or fails.
              logger.error('Job failed', { event: 'jobs.failed', jobId: job.id, err });
              reportError?.(err);
              throw err;
            }
          });
        }
      });
    },

    applySchedules: async () => {
      const declared = new Set<string>(schedules.map((schedule) => schedule.queue));
      for (const existing of await boss.getSchedules()) {
        if (!declared.has(existing.name)) await boss.unschedule(existing.name, existing.key);
      }
      for (const { queue, cron, tz, data } of schedules)
        await boss.schedule(queue, cron, data, { tz });
    },
  };
}

// What a process's budget gives pg-boss (ADR-054). The web only sends; the worker also fetches and
// completes jobs and runs the supervisor. The rest goes to the process's queries.
export const JOBS_CONNECTIONS = { web: 2, worker: 3 } as const;

// Migrate step only, as the owner role. Schema upgrades and queues live here. Returns the
// REINDEX statements for pg-boss's bloated indexes, which the app role can't rebuild (ADR-005).
export async function installJobs(connectionString: string): Promise<{ reindex: string[] }> {
  const boss = new PgBoss({
    connectionString,
    max: 2,
    schema: SCHEMA,
    migrate: true,
    createSchema: false,
    schedule: false,
    supervise: false,
  });
  await boss.start();
  try {
    for (const [name, { options }] of Object.entries<QueueDefinition>(queues)) {
      await boss.createQueue(name, options);
      // The policy can't change once the queue exists.
      const changeable = { ...options };
      delete changeable.policy;
      await boss.updateQueue(name, changeable);
    }
    return { reindex: await boss.getReindexCommands() };
  } finally {
    await boss.stop();
  }
}
