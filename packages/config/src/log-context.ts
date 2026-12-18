import { AsyncLocalStorage } from 'node:async_hooks';

// ADR-062: the ids every line written inside a job carries, without passing them around. Ids
// only: nothing from a request or a payload beyond the company it is for.
export type LogContext = {
  // The action a chain of work started from: a web request's id, or the first job's own.
  traceId?: string;
  jobId?: string;
  queue?: string;
  tenantId?: string;
};

const storage = new AsyncLocalStorage<LogContext>();

// Runs fn with these ids added to the context it is already in.
export function withLogContext<T>(context: LogContext, fn: () => T): T {
  return storage.run({ ...storage.getStore(), ...context }, fn);
}

export const currentLogContext = (): LogContext => storage.getStore() ?? {};
