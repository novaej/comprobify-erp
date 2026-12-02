import type { Logger } from '@comprobify/config/logger';
import { describe, expect, it, vi } from 'vitest';
import { UnsafeDatabaseError, assertSafeConnection, type Queryable } from './boot-guard';
import { createDatabase } from './context';

function fakeLogger(): Logger {
  const logger: Logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => logger,
  };
  return logger;
}

type RoleRow = {
  rolname: string;
  rolsuper: boolean;
  rolbypassrls: boolean;
  can_switch: boolean | null;
  inherits: boolean | null;
};

const app = (attributes: Partial<RoleRow> = {}): RoleRow => ({
  rolname: 'comprobify_app',
  rolsuper: false,
  rolbypassrls: false,
  can_switch: null,
  inherits: null,
  ...attributes,
});
const system = (attributes: Partial<RoleRow> = {}): RoleRow => ({
  rolname: 'comprobify_system',
  rolsuper: false,
  rolbypassrls: false,
  can_switch: true,
  inherits: false,
  ...attributes,
});

// Answers the role query; the catalog and rights queries find nothing wrong.
function fakeRoles(...roles: RoleRow[]): Queryable {
  const query = (text: string) =>
    Promise.resolve({ rows: text.includes('can_switch') ? roles : [] });
  return { query } as unknown as Queryable;
}

describe('boot guard (NFR-SEC-4)', () => {
  it('refuses a superuser', async () => {
    await expect(
      assertSafeConnection(fakeRoles(app({ rolsuper: true }), system())),
    ).rejects.toThrow(/superuser/);
  });

  it('refuses BYPASSRLS', async () => {
    await expect(
      assertSafeConnection(fakeRoles(app({ rolbypassrls: true }), system())),
    ).rejects.toBeInstanceOf(UnsafeDatabaseError);
  });

  it('accepts a plain role that can switch to the system role', async () => {
    await expect(assertSafeConnection(fakeRoles(app(), system()))).resolves.toBeUndefined();
  });

  // ADR-056: system context is a switch to its own role, never inherited.
  it('refuses a missing, inherited or unreachable system role', async () => {
    await expect(assertSafeConnection(fakeRoles(app()))).rejects.toThrow(/missing/);
    await expect(
      assertSafeConnection(fakeRoles(app(), system({ inherits: true }))),
    ).rejects.toThrow(/inherits/);
    await expect(
      assertSafeConnection(fakeRoles(app(), system({ can_switch: false }))),
    ).rejects.toThrow(/can't switch/);
    await expect(
      assertSafeConnection(fakeRoles(app(), system({ rolbypassrls: true }))),
    ).rejects.toThrow(/BYPASSRLS/);
  });
});

describe('context arguments (NFR-SEC-2)', () => {
  // Rejected before any connection, so no database is needed.
  const db = createDatabase({
    connectionString: 'postgres://nobody@127.0.0.1:1/none',
    logger: fakeLogger(),
  });

  it.each(['', '   '])('refuses an empty system reason: %j', async (reason) => {
    await expect(db.withSystem(reason, () => Promise.resolve())).rejects.toThrow(/reason/);
  });

  it.each(['', '42', 'not-a-uuid'])('refuses a malformed user id: %j', async (userId) => {
    await expect(db.withUser(userId, () => Promise.resolve())).rejects.toThrow(/user id/);
  });

  it.each(['', '42', 'not-a-uuid'])('refuses a malformed tenant id: %j', async (tenantId) => {
    await expect(db.withTenant({ tenantId }, () => Promise.resolve())).rejects.toThrow(/tenant id/);
  });
});
