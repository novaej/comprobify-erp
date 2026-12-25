import { randomUUID } from 'node:crypto';
import {
  acceptInvitation,
  changeRole,
  chooseActiveOrganization,
  createAuth,
  createJobs,
  createKeyCipher,
  certificateStatus,
  createRateLimiter,
  createVerifiedUser,
  fixedClock,
  goLive,
  inviteMember,
  listAuditEvents,
  listOrganizations,
  onboardOrganization,
  recordSessionStart,
  replaceCertificate,
  resolveActor,
  setNegativeStockRule,
  setOverride,
  transferOwnership,
  type ActorContext,
  type Auth,
  type CreatedOrganization,
  type Jobs,
} from '@comprobify/core';
import { createTestP12, testRuc } from '@comprobify/core/testing';
import { type Database } from '@comprobify/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appDatabase, appUrl, grantSeats, superAdmin, testLogger } from './helpers';

// FR-NOT-4, FR-ONB-5.
describe('audit log and go-live', () => {
  const clock = fixedClock(new Date().toISOString());
  let db: Database;
  let jobs: Jobs;
  let auth: Auth;
  let org: CreatedOrganization;
  let owner: string;
  let ownerCtx: ActorContext;
  let ruc: string;

  const user = async () => {
    const email = `a.${randomUUID()}@example.com`;
    const { id } = await createVerifiedUser(auth, {
      name: `User ${email.slice(2, 8)}`,
      email,
      password: 'correct horse battery',
      locale: 'es',
    });
    return { id, email };
  };
  const tokenFor = (email: string) =>
    db.withSystem('test: read the queued invitation email', async ({ executeSql }) => {
      const { rows } = await executeSql<{ url: string }>(
        `SELECT data->'params'->>'url' AS url FROM pgboss.job WHERE name = 'email.send' AND data->>'to' = $1 ORDER BY created_on DESC LIMIT 1`,
        [email],
      );
      return new URL(rows[0]!.url).searchParams.get('token')!;
    });
  const join = async (role: 'ADMIN' | 'ACCOUNTANT' | 'VIEWER') => {
    const member = await user();
    await inviteMember(
      ownerCtx,
      db,
      { email: member.email, role, locale: 'es' },
      {
        jobs,
        appUrl: 'https://app.test',
        rateLimiter: createRateLimiter(db.identity, () => clock.now()),
      },
    );
    await acceptInvitation(
      db,
      { token: await tokenFor(member.email), userId: member.id, userEmail: member.email },
      clock,
    );
    return {
      ...member,
      ctx: await resolveActor(db, { userId: member.id, tenantId: org.realTenantId, clock }),
    };
  };
  const actions = async (ctx = ownerCtx) =>
    (await listAuditEvents(ctx, db)).map((event) => event.action);

  beforeAll(async () => {
    db = appDatabase();
    jobs = createJobs({ connectionString: appUrl, role: 'web', logger: testLogger() });
    await jobs.start();
    auth = createAuth({
      db: db.identity,
      secret: 'integration-test-secret-integration-test-secret',
      appUrl: 'https://app.test',
      emails: { verification: () => Promise.resolve(), passwordReset: () => Promise.resolve() },
    });
    owner = (await user()).id;
    ruc = testRuc();
    org = await onboardOrganization(
      db,
      {
        ownerUserId: owner,
        ruc,
        legalName: 'Eta S.A.',
        tradeName: null,
        mainAddress: 'Loja',
        branch: { code: '001', name: 'Matriz', address: null },
        issuePointCode: '001',
        certificate: { file: createTestP12({ ruc }), password: 'secret' },
        logo: null,
      },
      { keyCipher: createKeyCipher('d'.repeat(64)), clock },
    );
    await grantSeats(db, org);
    ownerCtx = await resolveActor(db, { userId: owner, tenantId: org.realTenantId, clock });
  });

  afterAll(async () => {
    await jobs.stop();
    await db.close();
  });

  it('renews the signature in the company and its twin, and refuses a wrong one', async () => {
    const keyCipher = createKeyCipher('d'.repeat(64));
    const twinCtx = await resolveActor(db, { userId: owner, tenantId: org.twinTenantId, clock });
    const notAfter = new Date(Date.now() + 400 * 86_400_000);
    await expect(
      replaceCertificate(
        ownerCtx,
        db,
        { file: createTestP12({ ruc: testRuc() }), password: 'secret' },
        { keyCipher },
      ),
    ).rejects.toMatchObject({ code: 'CERTIFICATE_RUC_MISMATCH' });
    await expect(
      replaceCertificate(
        ownerCtx,
        db,
        { file: createTestP12({ ruc }), password: 'wrong' },
        { keyCipher },
      ),
    ).rejects.toMatchObject({ code: 'CERTIFICATE_PASSWORD_INVALID' });

    await replaceCertificate(
      ownerCtx,
      db,
      { file: createTestP12({ ruc, notAfter }), password: 'secret' },
      { keyCipher },
    );
    for (const ctx of [ownerCtx, twinCtx]) {
      const status = await certificateStatus(db, ctx);
      expect(status.state).toBe('ok');
      expect(status).toHaveProperty('notAfter');
    }
    expect((await actions()).filter((action) => action === 'certificate.uploaded')).toHaveLength(2);
  });

  it('records the organization and its certificate in both the company and its twin', async () => {
    expect(await actions()).toEqual(
      expect.arrayContaining(['organization.created', 'certificate.uploaded']),
    );
    const twinCtx = await resolveActor(db, { userId: owner, tenantId: org.twinTenantId, clock });
    expect(await actions(twinCtx)).toEqual(
      expect.arrayContaining(['organization.created', 'certificate.uploaded']),
    );
  });

  it('shows the test copy the changes made to the company itself', async () => {
    // Recorded on the real company; the owner looking at the test copy must still see it.
    await setNegativeStockRule(ownerCtx, db, 'BLOCK');
    const twinCtx = await resolveActor(db, { userId: owner, tenantId: org.twinTenantId, clock });
    expect(await actions(twinCtx)).toContain('organization.settings_changed');
    // Recorded on both at creation, shown once.
    expect(
      (await actions(twinCtx)).filter((action) => action === 'organization.created'),
    ).toHaveLength(1);
  });

  it('shows an operator who acted on the company as Comprobify, not by name', async () => {
    const operator = await superAdmin(db);
    await setOverride(operator, db, {
      realTenantId: org.realTenantId,
      featureKey: 'MAX_BRANCHES',
      effect: 'LIMIT',
      limitValue: 2,
      reason: 'test',
    });
    const events = await listAuditEvents(ownerCtx, db);
    expect(events.some((event) => event.actorName === 'Comprobify')).toBe(true);
    expect(events.some((event) => event.actorName === 'Operator')).toBe(false);
  });

  it('records member changes in the company log, with who did it to whom', async () => {
    const member = await join('VIEWER');
    await changeRole(ownerCtx, db, { userId: member.id, role: 'ACCOUNTANT' });
    const events = await listAuditEvents(ownerCtx, db);
    expect(events.find((event) => event.action === 'member.role_changed')).toMatchObject({
      details: { role: 'ACCOUNTANT' },
      actorName: expect.any(String) as unknown,
    });
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['member.invited', 'member.joined', 'member.role_changed']),
    );
  });

  it('writes nothing for a refused change', async () => {
    const before = (await listAuditEvents(ownerCtx, db)).length;
    await expect(changeRole(ownerCtx, db, { userId: owner, role: 'VIEWER' })).rejects.toMatchObject(
      { code: 'OWNER_PROTECTED' },
    );
    expect((await listAuditEvents(ownerCtx, db)).length).toBe(before);
  });

  it('lets only audit.read see the log', async () => {
    // The accountant reads what the business did, not who signed in or changed a role (ADR-041).
    const accountant = await join('ACCOUNTANT');
    await expect(
      listAuditEvents(accountant.ctx, db, { category: 'ACCOUNT' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(
      listAuditEvents(accountant.ctx, db, { category: 'OPERATIONS' }),
    ).resolves.toBeInstanceOf(Array);
  });

  it('shows someone without audit permissions only what they did themselves', async () => {
    const viewer = await join('VIEWER');
    const own = await listAuditEvents(viewer.ctx, db);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((event) => event.actorName === `User ${viewer.email.slice(2, 8)}`)).toBe(true);
    // The owner can narrow the whole log to their own acts.
    const all = await listAuditEvents(ownerCtx, db);
    const mine = await listAuditEvents(ownerCtx, db, { mine: true });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.length).toBeLessThan(all.length);
    expect(new Set(mine.map((event) => event.actorName)).size).toBe(1);
  });

  it('cannot be edited or deleted by the app role', async () => {
    for (const statement of [
      "UPDATE audit_events SET action = 'session.started'",
      'DELETE FROM audit_events',
    ]) {
      await expect(
        db.withTenant({ tenantId: org.realTenantId }, ({ executeSql }) => executeSql(statement)),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('records a session once per company, however many pages it opens', async () => {
    const sessionId = randomUUID();
    for (let i = 0; i < 3; i++)
      await recordSessionStart(db, { tenantId: org.realTenantId, userId: owner, sessionId });
    await recordSessionStart(db, {
      tenantId: org.realTenantId,
      userId: owner,
      sessionId: randomUUID(),
    });
    expect((await actions()).filter((action) => action === 'session.started')).toHaveLength(2);
  });

  describe('go-live (FR-ONB-5)', () => {
    it('is refused to anyone but the owner', async () => {
      const admin = await join('ADMIN');
      await expect(goLive(admin.ctx, db)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });

    it('takes the real company live once, from the test copy too, and opens production', async () => {
      const fromTwin = await resolveActor(db, { userId: owner, tenantId: org.twinTenantId, clock });
      await expect(goLive(fromTwin, db)).resolves.toEqual({
        realTenantId: org.realTenantId,
        copied: null,
      });
      await expect(goLive(ownerCtx, db)).rejects.toMatchObject({ code: 'ALREADY_LIVE' });

      const entries = await listOrganizations(db, owner);
      expect(entries[0]).toMatchObject({ live: true });
      expect(chooseActiveOrganization(entries, org.realTenantId)).toMatchObject({
        mode: 'PRODUCTION',
      });
      expect(await actions()).toContain('organization.went_live');
    });
  });

  // Last: it changes who owns the company (ADR-044).
  describe('ownership transfer', () => {
    it('hands the company and its test copy to a member, and leaves the old owner an admin', async () => {
      const member = await join('ACCOUNTANT');
      const admin = await join('ADMIN');
      await expect(
        transferOwnership(admin.ctx, db, { userId: member.id, confirmation: member.email }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(
        transferOwnership(ownerCtx, db, { userId: member.id, confirmation: 'someone@example.com' }),
      ).rejects.toMatchObject({ code: 'CONFIRMATION_MISMATCH' });
      await expect(
        transferOwnership(ownerCtx, db, { userId: owner, confirmation: 'x' }),
      ).rejects.toMatchObject({ code: 'OWNER_PROTECTED' });

      await transferOwnership(ownerCtx, db, {
        userId: member.id,
        confirmation: ` ${member.email.toUpperCase()} `,
      });
      for (const tenantId of [org.realTenantId, org.twinTenantId]) {
        expect(
          (await resolveActor(db, { userId: member.id, tenantId, clock })).permissions,
        ).toContain('organization.go_live');
        const before = await resolveActor(db, { userId: owner, tenantId, clock });
        expect(before.permissions).toContain('users.manage');
        expect(before.permissions).not.toContain('organization.go_live');
      }
      expect(await actions()).toContain('member.ownership_transferred');
    });
  });
});
