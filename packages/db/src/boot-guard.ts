import type { QueryResultRow } from 'pg';

export type Queryable = {
  query: <Row extends QueryResultRow>(text: string, values?: unknown[]) => Promise<{ rows: Row[] }>;
};

export class UnsafeDatabaseError extends Error {
  override readonly name = 'UnsafeDatabaseError';
}

// The forms pg_get_expr prints for our policies (ADR-056). The tenant one is a plain equality, so
// Postgres uses it as an index condition; system context is a role of its own, never an OR.
const TENANT_EXPRESSION =
  '(tenant_id = ( SELECT app_require_tenant_id() AS app_require_tenant_id))';
const SYSTEM_EXPRESSION = '( SELECT app_is_system() AS app_is_system)';
// The OR form, still right for the two special tables: their rows are few, read one at a time.
const LEGACY_EXPRESSION = '(app_is_system() OR (tenant_id = app_require_tenant_id()))';
const SYSTEM_ROLE = 'comprobify_system';

type ExpectedPolicy = { name: string; roles: string[]; using: string; check: string };

// ADR-010: the only tables with policies other than the standard pair.
const SPECIAL_POLICIES: Record<string, ExpectedPolicy[]> = {
  'public.memberships': [
    {
      name: 'tenant_or_user',
      roles: ['public'],
      using: 'app_can_see_membership(tenant_id, user_id)',
      check: LEGACY_EXPRESSION,
    },
  ],
  'public.tenants': [
    {
      name: 'tenant_self',
      roles: ['public'],
      using: 'app_can_see_tenant(id)',
      check: '(app_is_system() OR (id = app_require_tenant_id()))',
    },
  ],
};

// Every other tenant table: its company's rows for everyone, and every row for the system role
// and the owner (whose migrations read rows), both only in their context.
const standardPolicies = (owner: string): ExpectedPolicy[] => [
  {
    name: 'tenant_isolation',
    roles: ['public'],
    using: TENANT_EXPRESSION,
    check: TENANT_EXPRESSION,
  },
  {
    name: 'system_access',
    roles: [SYSTEM_ROLE, owner].sort(),
    using: SYSTEM_EXPRESSION,
    check: SYSTEM_EXPRESSION,
  },
];

type CatalogRow = {
  name: string;
  owner: string;
  enabled: boolean;
  forced: boolean;
  policies: { name: string; command: string; roles: string[]; using: string; check: string }[];
  permissive: number;
};

// NFR-SEC-5: no allow-list. Shared by the boot guard and the catalog test.
export async function findUnprotectedTables(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<CatalogRow>(
    `SELECT format('%I.%I', n.nspname, c.relname) AS name,
            pg_get_userbyid(c.relowner) AS owner,
            c.relrowsecurity AS enabled,
            c.relforcerowsecurity AS forced,
            COALESCE((
              SELECT json_agg(json_build_object(
                'name', p.polname,
                'command', p.polcmd,
                'roles', (SELECT json_agg(CASE WHEN r = 0 THEN 'public' ELSE pg_get_userbyid(r) END)
                          FROM unnest(p.polroles) r),
                'using', pg_get_expr(p.polqual, p.polrelid),
                'check', pg_get_expr(p.polwithcheck, p.polrelid)))
              FROM pg_policy p WHERE p.polrelid = c.oid AND p.polpermissive
            ), '[]') AS policies,
            (SELECT count(*)::int FROM pg_policy p
             WHERE p.polrelid = c.oid AND p.polpermissive) AS permissive
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p')
       AND n.nspname NOT LIKE 'pg\\_%'
       AND n.nspname NOT IN ('information_schema', 'pgboss', 'drizzle')
       AND (
         EXISTS (SELECT 1 FROM pg_attribute a
                 WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
         OR format('%I.%I', n.nspname, c.relname) = ANY($1)
       )
     ORDER BY 1`,
    [Object.keys(SPECIAL_POLICIES)],
  );

  const tables = rows.flatMap((row) => {
    const problems: string[] = [];
    if (!row.enabled) problems.push(`${row.name}: RLS is not enabled`);
    if (!row.forced) problems.push(`${row.name}: RLS is not forced`);
    const expected = SPECIAL_POLICIES[row.name] ?? standardPolicies(row.owner);
    for (const policy of expected) {
      const matches = row.policies.some(
        (found) =>
          found.name === policy.name &&
          found.command === '*' &&
          [...found.roles].sort().join() === policy.roles.join() &&
          found.using === policy.using &&
          found.check === policy.check,
      );
      if (!matches) problems.push(`${row.name}: policy ${policy.name} is missing or changed`);
    }
    // Permissive policies are OR-ed, so an extra one widens access.
    if (row.permissive > expected.length) problems.push(`${row.name}: extra permissive policy`);
    return problems;
  });
  return [...tables, ...(await findRightsDrift(db))];
}

// ADR-056: the system role may do exactly what the app may, so switching to it widens which
// rows are seen and nothing else. Rights granted to one and not the other are listed. Compared
// with session_user, the app, so it reads the same from inside system context.
async function findRightsDrift(db: Queryable): Promise<string[]> {
  const { rows } = await db.query<{ only: string; object: string; privilege: string }>(
    `WITH rights AS (
       SELECT 'schema ' || n.nspname AS object, a.privilege_type AS privilege, a.grantee
       FROM pg_namespace n, aclexplode(n.nspacl) a
       WHERE n.nspname IN ('public', 'pgboss')
       UNION ALL
       SELECT format('%I.%I', n.nspname, c.relname), a.privilege_type, a.grantee
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
       WHERE n.nspname IN ('public', 'pgboss')
       UNION ALL
       SELECT format('%I.%I.%I', n.nspname, c.relname, att.attname), a.privilege_type, a.grantee
       FROM pg_attribute att
       JOIN pg_class c ON c.oid = att.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(att.attacl) a
       WHERE n.nspname IN ('public', 'pgboss')
       UNION ALL
       SELECT 'function ' || p.oid::regprocedure::text, a.privilege_type, a.grantee
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) a
       WHERE n.nspname IN ('public', 'pgboss')
       UNION ALL
       SELECT 'default ' || d.defaclobjtype::text || ' in ' || coalesce(n.nspname, 'any schema'),
              a.privilege_type, a.grantee
       FROM pg_default_acl d
       LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
     ),
     app AS (SELECT object, privilege FROM rights WHERE grantee = (SELECT oid FROM pg_roles WHERE rolname = session_user)),
     system AS (SELECT object, privilege FROM rights WHERE grantee = (SELECT oid FROM pg_roles WHERE rolname = $1))
     SELECT 'app' AS only, * FROM (SELECT * FROM app EXCEPT SELECT * FROM system) a
     UNION ALL
     SELECT 'system', * FROM (SELECT * FROM system EXCEPT SELECT * FROM app) s
     ORDER BY 2, 3`,
    [SYSTEM_ROLE],
  );
  return rows.map(
    (row) => `${row.object}: ${row.privilege} is granted to the ${row.only} role only (ADR-056)`,
  );
}

// NFR-SEC-4: a role that bypasses RLS turns every policy into a silent no-op.
export async function assertSafeConnection(db: Queryable): Promise<void> {
  const { rows } = await db.query<{
    rolname: string;
    rolsuper: boolean;
    rolbypassrls: boolean;
    can_switch: boolean | null;
    inherits: boolean | null;
  }>(
    `SELECT r.rolname, r.rolsuper, r.rolbypassrls,
            CASE WHEN r.rolname = $1 THEN pg_has_role(current_user, $1, 'SET') END AS can_switch,
            CASE WHEN r.rolname = $1 THEN pg_has_role(current_user, $1, 'USAGE') END AS inherits
     FROM pg_roles r WHERE r.rolname IN (current_user, $1)`,
    [SYSTEM_ROLE],
  );
  const role = rows.find((row) => row.rolname !== SYSTEM_ROLE);
  const system = rows.find((row) => row.rolname === SYSTEM_ROLE);
  const problems = await findUnprotectedTables(db);
  if (!role) problems.unshift('connected role was not found');
  if (role?.rolsuper) problems.unshift('connected role is a superuser');
  if (role?.rolbypassrls) problems.unshift('connected role has BYPASSRLS');
  // ADR-056: system context is a switch to this role, which must widen rows, never rights.
  if (!system) problems.unshift(`the ${SYSTEM_ROLE} role is missing`);
  if (system?.rolsuper || system?.rolbypassrls)
    problems.unshift(`${SYSTEM_ROLE} is a superuser or has BYPASSRLS`);
  if (system && !system.can_switch)
    problems.unshift(`connected role can't switch to ${SYSTEM_ROLE}`);
  // Inheriting it would apply its policy to every query, and the tenant one would match all.
  if (system?.inherits) problems.unshift(`connected role inherits ${SYSTEM_ROLE}`);
  if (problems.length > 0) {
    throw new UnsafeDatabaseError(`Refusing to start:\n  ${problems.join('\n  ')}`);
  }
}
