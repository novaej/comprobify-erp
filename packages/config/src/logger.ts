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

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

// An Error, or a copy of one: pg-boss emits its failures as plain objects with the message and
// stack. Still only these fields, whatever else the object holds.
function serializeError(err: unknown): Record<string, unknown> {
  if (typeof err !== 'object' || err === null) return { type: typeof err };
  const fields = err as Record<string, unknown>;
  const message = text(fields.message);
  if (!(err instanceof Error) && message === undefined) return { type: typeof err };
  return {
    type: err instanceof Error ? err.name : 'Error',
    message,
    stack: text(fields.stack),
    code: text(fields.code),
  };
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
