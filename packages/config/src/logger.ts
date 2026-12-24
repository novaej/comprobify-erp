import { pino, type DestinationStream, type TransportTargetOptions } from 'pino';
import { currentLogContext } from './log-context';
import type { LogEvent } from './log-events';

export { currentLogContext, withLogContext, type LogContext } from './log-context';
export { LOG_EVENTS, type LogEvent, type LogEventInfo } from './log-events';

export type LogFields = {
  requestId?: string;
  // The action a chain of work started from, across web and worker (ADR-062).
  traceId?: string;
  tenantId?: string;
  userId?: string;
  jobId?: string;
  queue?: string;
  accessKey?: string;
  // One of the catalog's names (ADR-061), so a typo fails the typecheck.
  event?: LogEvent;
  reason?: string;
  durationMs?: number;
  // A request to the public API (ADR-067): `GET /v1/documents/{id}`, never the path's values.
  route?: string;
  apiKeyId?: string;
  // A call to an outside service (ADR-060): which call, how it ended, and where it went.
  operation?: string;
  outcome?: string;
  httpStatus?: number;
  host?: string;
  err?: unknown;
};

export type Logger = {
  [Level in 'debug' | 'info' | 'warn' | 'error']: (message: string, fields?: LogFields) => void;
} & {
  child: (fields: LogFields) => Logger;
};

export type LoggerOptions = {
  service: string;
  level: string;
  pretty?: boolean;
  betterstackSourceToken?: string | undefined;
  // Required with the token: where the source takes its logs.
  betterstackIngestingHost?: string | undefined;
  destination?: DestinationStream;
};

const ALLOWED: readonly (keyof LogFields)[] = [
  'requestId',
  'traceId',
  'tenantId',
  'userId',
  'jobId',
  'queue',
  'accessKey',
  'event',
  'reason',
  'durationMs',
  'route',
  'apiKeyId',
  'operation',
  'outcome',
  'httpStatus',
  'host',
];

function serializeError(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { type: typeof err };
  const code = 'code' in err && typeof err.code === 'string' ? err.code : undefined;
  return { type: err.name, message: err.message, stack: err.stack, code };
}

// Copies known keys only, so a spread request can't reach the logs (lesson 6).
function pick(fields: LogFields = {}): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of ALLOWED) {
    if (fields[key] !== undefined) picked[key] = fields[key];
  }
  if (fields.err !== undefined) picked.err = serializeError(fields.err);
  return picked;
}

function wrap(base: pino.Logger): Logger {
  return {
    debug: (message, fields) => base.debug(pick(fields), message),
    info: (message, fields) => base.info(pick(fields), message),
    warn: (message, fields) => base.warn(pick(fields), message),
    error: (message, fields) => base.error(pick(fields), message),
    child: (fields) => wrap(base.child(pick(fields))),
  };
}

export function transportTargets(options: LoggerOptions): TransportTargetOptions[] {
  const stdout: TransportTargetOptions = options.pretty
    ? { target: 'pino-pretty', options: { destination: 1 } }
    : { target: 'pino/file', options: { destination: 1 } };
  if (!options.betterstackSourceToken || !options.betterstackIngestingHost) return [stdout];
  return [
    stdout,
    {
      target: '@logtail/pino',
      options: {
        sourceToken: options.betterstackSourceToken,
        options: { endpoint: options.betterstackIngestingHost },
      },
    },
  ];
}

export function createLogger(options: LoggerOptions): Logger {
  const config = {
    level: options.level,
    base: { service: options.service },
    // pick() already serialized it; pino's default would rewrite `type`.
    serializers: { err: (value: unknown) => value },
    // The job's ids on every line written inside it (ADR-062); a line's own fields win.
    mixin: () => pick(currentLogContext()),
  };
  if (options.destination) return wrap(pino(config, options.destination));
  return wrap(pino(config, pino.transport({ targets: transportTargets(options) })));
}
