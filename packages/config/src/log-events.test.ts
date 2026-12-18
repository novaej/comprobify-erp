import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOG_EVENTS } from './log-events';

// ADR-061: the catalog, its table in the docs and the code agree.
const root = join(import.meta.dirname, '..', '..', '..');

const sources = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });

describe('the log event catalog', () => {
  it('is the table in docs/guides/log-events.md, name for name and level for level', () => {
    const table = readFileSync(join(root, 'docs/guides/log-events.md'), 'utf8')
      .split('\n')
      .map((line) => /^\| `([a-z_.]+)` \| ([^|]+) \|/.exec(line))
      .filter((match) => match !== null)
      .map((match) => [match[1], match[2]!.trim()]);
    expect(Object.fromEntries(table)).toEqual(
      Object.fromEntries(
        Object.entries(LOG_EVENTS).map(([name, info]) => [
          name,
          info.levels.map((level) => `\`${level}\``).join(', '),
        ]),
      ),
    );
  });

  it('lists only events the code logs', () => {
    const code = ['packages', 'apps/web/src', 'apps/worker/src']
      .flatMap((dir) => sources(join(root, dir)))
      .filter((path) => !path.endsWith('log-events.ts'))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    const logged = new Set([...code.matchAll(/event: '([a-z_.]+)'/g)].map((match) => match[1]));
    expect(Object.keys(LOG_EVENTS).filter((name) => !logged.has(name))).toEqual([]);
  });
});
