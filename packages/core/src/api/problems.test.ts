import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { DomainError } from '../kernel';
import { PROBLEM_STATUS, problemOf, problemStatus } from './problems';

// Every code core throws, read from its source.
function thrownCodes(): Set<string> {
  const codes = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
        for (const match of readFileSync(path, 'utf8').matchAll(/DomainError\(\s*'([A-Z_]+)'/g))
          codes.add(match[1]!);
    }
  };
  walk(join(import.meta.dirname, '..'));
  return codes;
}

// ADR-067.
describe('API errors', () => {
  it('gives every code core throws a status, and none that sounds like another a 422', () => {
    const codes = thrownCodes();
    expect(codes.size).toBeGreaterThan(100);
    const suspicious = /FORBIDDEN|NOT_ALLOWED|LIMIT|QUOTA|RATE|SUSPENDED|PAST_DUE|UNAVAILABLE/;
    const unmapped = [...codes].filter(
      (code) => suspicious.test(code) && !(code in PROBLEM_STATUS),
    );
    // Broken rules despite their names, decided one by one: a new code like these decides too.
    expect(unmapped.sort()).toEqual([
      'ALREADY_SUSPENDED',
      'CONSUMER_FINAL_LIMIT',
      'LIMIT_NOT_SET',
      'NOTIFICATION_CHANNEL_UNAVAILABLE',
      'NOT_A_LIMIT',
      'NOT_SUSPENDED',
    ]);
    for (const code of codes) expect([403, 404, 409, 422, 429, 503]).toContain(problemStatus(code));
  });

  it('maps the codes a client acts on', () => {
    expect(problemStatus('NOT_FOUND')).toBe(404);
    expect(problemStatus('INVOICE_NOT_FOUND')).toBe(404);
    expect(problemStatus('FORBIDDEN')).toBe(403);
    expect(problemStatus('FEATURE_NOT_ENABLED')).toBe(403);
    expect(problemStatus('LIMIT_REACHED')).toBe(409);
    expect(problemStatus('RATE_LIMITED')).toBe(429);
    expect(problemStatus('INVOICE_TOTAL_MISMATCH')).toBe(422);
    // Named in the body, so the request is wrong, not the URL.
    expect(problemStatus('ISSUE_POINT_NOT_FOUND')).toBe(422);
  });

  it('turns a refused query into each field and what is wrong with it', () => {
    const result = z.object({ limit: z.number().max(100) }).safeParse({ limit: 500 });
    const body = problemOf(result.error);
    expect(body).toMatchObject({
      type: 'https://docs.comprobify.com/api/errors/VALIDATION_FAILED',
      code: 'VALIDATION_FAILED',
      status: 422,
      errors: [{ path: 'limit' }],
    });
  });

  it('keeps a domain error’s code and leaves anything else to the caller', () => {
    expect(problemOf(new DomainError('LIMIT_REACHED', 'Limit API_KEYS_MAX reached'))).toMatchObject(
      { code: 'LIMIT_REACHED', status: 409, title: 'Conflict' },
    );
    expect(problemOf(new Error('connection refused'))).toBeNull();
  });
});
