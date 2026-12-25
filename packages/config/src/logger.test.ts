import { describe, expect, it } from 'vitest';
import { createLogger, transportTargets, withLogContext, type LogFields } from './logger';

function capture(level = 'info') {
  const lines: Record<string, unknown>[] = [];
  const destination = {
    write: (line: string) => void lines.push(JSON.parse(line) as Record<string, unknown>),
  };
  return { lines, logger: createLogger({ service: 'test', level, destination }) };
}

describe('createLogger', () => {
  it('writes JSON with the service and allowed fields', () => {
    const { lines, logger } = capture();
    logger.info('hello', { tenantId: 't-1', jobId: 'j-1', durationMs: 5 });
    expect(lines[0]).toMatchObject({
      service: 'test',
      msg: 'hello',
      tenantId: 't-1',
      jobId: 'j-1',
      durationMs: 5,
    });
  });

  it('keeps the fields of a call to an outside service (ADR-060)', () => {
    const { lines, logger } = capture();
    logger.info('SRI reception: RECEIVED', {
      event: 'sri.call',
      operation: 'reception',
      outcome: 'RECEIVED',
      httpStatus: 200,
      host: 'cel.sri.gob.ec',
      durationMs: 812,
    });
    expect(lines[0]).toMatchObject({
      operation: 'reception',
      outcome: 'RECEIVED',
      httpStatus: 200,
      host: 'cel.sri.gob.ec',
      durationMs: 812,
    });
  });

  it('adds the ids of the job a line is written in, and a line’s own fields win (ADR-062)', () => {
    const { lines, logger } = capture();
    withLogContext({ traceId: 'trace-1', jobId: 'job-1', queue: 'sri.send' }, () => {
      withLogContext({ tenantId: 't-1' }, () => logger.info('inside', { event: 'sri.call' }));
      logger.info('own', { event: 'jobs.failed', jobId: 'job-2' });
    });
    logger.info('outside');
    expect(lines[0]).toMatchObject({
      traceId: 'trace-1',
      jobId: 'job-1',
      queue: 'sri.send',
      tenantId: 't-1',
      event: 'sri.call',
    });
    expect(lines[1]).toMatchObject({ traceId: 'trace-1', jobId: 'job-2' });
    expect(lines[2]).not.toHaveProperty('traceId');
  });

  it('drops fields outside the allow-list', () => {
    const { lines, logger } = capture();
    const request = { requestId: 'r-1', authorization: 'Bearer x', query: 'token=y' };
    logger.info('request', request);
    expect(lines[0]).toHaveProperty('requestId', 'r-1');
    expect(JSON.stringify(lines[0])).not.toMatch(/Bearer|token=y/);
  });

  it('keeps child fields on the allow-list too', () => {
    const { lines, logger } = capture();
    logger.child({ requestId: 'r-1', password: 'x' } as LogFields).warn('child');
    expect(lines[0]).toHaveProperty('requestId', 'r-1');
    expect(lines[0]).not.toHaveProperty('password');
  });

  it('serializes only known error fields', () => {
    const { lines, logger } = capture();
    const err = Object.assign(new Error('boom'), { code: 'E_X', config: { headers: 'secret' } });
    logger.error('failed', { err });
    expect(lines[0]?.err).toMatchObject({ type: 'Error', message: 'boom', code: 'E_X' });
    expect(JSON.stringify(lines[0])).not.toContain('secret');
  });

  it("reads pg-boss's copy of an error, still only the known fields", () => {
    const { lines, logger } = capture();
    const cause = Object.assign(new Error('getaddrinfo EAI_AGAIN db.example'), {
      code: 'EAI_AGAIN',
      hostname: 'db.example',
    });
    // As pg-boss emits a worker's failure (manager.js, onError).
    const err = { ...cause, message: cause.message, stack: cause.stack, queue: 'sri.authorize' };
    logger.error('failed', { err });
    expect(lines[0]?.err).toEqual({
      type: 'Error',
      message: 'getaddrinfo EAI_AGAIN db.example',
      stack: cause.stack,
      code: 'EAI_AGAIN',
    });
  });

  it('does not stringify a thrown non-error', () => {
    const { lines, logger } = capture();
    logger.error('failed', { err: { password: 'x' } });
    expect(lines[0]?.err).toEqual({ type: 'object' });
  });

  it('respects the level', () => {
    const { lines, logger } = capture('warn');
    logger.info('hidden');
    logger.warn('shown');
    expect(lines.map((line) => line.msg)).toEqual(['shown']);
  });
});

describe('transportTargets', () => {
  it('ships to Better Stack only with the token and its source’s host (ADR-008)', () => {
    const base = { service: 'test', level: 'info' };
    expect(transportTargets(base).map((target) => target.target)).toEqual(['pino/file']);
    expect(transportTargets({ ...base, betterstackSourceToken: 'token' })).toHaveLength(1);
    expect(
      transportTargets({
        ...base,
        betterstackSourceToken: 'token',
        betterstackIngestingHost: 's123.eu-nbg-2.betterstackdata.com',
      })[1],
    ).toEqual({
      target: '@logtail/pino',
      options: {
        sourceToken: 'token',
        options: { endpoint: 's123.eu-nbg-2.betterstackdata.com' },
      },
    });
  });
});
