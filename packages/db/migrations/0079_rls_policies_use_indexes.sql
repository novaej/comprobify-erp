-- ADR-056: the tenant policy as a plain equality, which Postgres uses as an index condition.
-- "system OR tenant_id = tenant" is none, so a query that left the tenant to RLS read every
-- company's rows, and called the plpgsql check once a row. System context moves to its own
-- role, comprobify_system, which the app switches to (SET LOCAL ROLE) and never inherits.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'comprobify_system') THEN
    RAISE EXCEPTION 'The comprobify_system role is missing: create it as an admin first (docs/deployment.md, ADR-056)';
  END IF;
END
$$;
--> statement-breakpoint

-- The system role may do what the app may, no more: the same rights, copied from the catalog. A
-- test holds the two equal from here on.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT n.nspname, a.privilege_type
    FROM pg_namespace n, aclexplode(n.nspacl) a
    WHERE a.grantee = 'comprobify_app'::regrole AND n.nspname IN ('public', 'pgboss')
  LOOP
    EXECUTE format('GRANT %s ON SCHEMA %I TO comprobify_system', item.privilege_type, item.nspname);
  END LOOP;

  FOR item IN
    SELECT c.oid::regclass AS target, c.relkind, a.privilege_type
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
    WHERE a.grantee = 'comprobify_app'::regrole AND n.nspname IN ('public', 'pgboss')
  LOOP
    EXECUTE format(
      'GRANT %s ON %s %s TO comprobify_system',
      item.privilege_type,
      CASE WHEN item.relkind = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END,
      item.target
    );
  END LOOP;

  FOR item IN
    SELECT c.oid::regclass AS target, att.attname, a.privilege_type
    FROM pg_attribute att
    JOIN pg_class c ON c.oid = att.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(att.attacl) a
    WHERE a.grantee = 'comprobify_app'::regrole AND n.nspname IN ('public', 'pgboss')
  LOOP
    EXECUTE format(
      'GRANT %s (%I) ON TABLE %s TO comprobify_system',
      item.privilege_type,
      item.attname,
      item.target
    );
  END LOOP;

  FOR item IN
    SELECT p.oid::regprocedure AS target, a.privilege_type
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace, aclexplode(p.proacl) a
    WHERE a.grantee = 'comprobify_app'::regrole AND n.nspname IN ('public', 'pgboss')
  LOOP
    EXECUTE format('GRANT %s ON FUNCTION %s TO comprobify_system', item.privilege_type, item.target);
  END LOOP;

  -- What the owner's future tables, sequences and functions grant the app.
  FOR item IN
    SELECT pg_get_userbyid(d.defaclrole) AS owner, n.nspname, d.defaclobjtype, a.privilege_type
    FROM pg_default_acl d
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace, aclexplode(d.defaclacl) a
    WHERE a.grantee = 'comprobify_app'::regrole AND d.defaclobjtype IN ('r', 'S', 'f')
  LOOP
    EXECUTE format(
      'ALTER DEFAULT PRIVILEGES FOR ROLE %I %s GRANT %s ON %s TO comprobify_system',
      item.owner,
      CASE WHEN item.nspname IS NULL THEN '' ELSE format('IN SCHEMA %I', item.nspname) END,
      item.privilege_type,
      CASE item.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' ELSE 'FUNCTIONS' END
    );
  END LOOP;
END
$$;
--> statement-breakpoint

-- tenant_isolation applies to every role; system_access only to the system role and the owner,
-- whose migrations read rows in system context (mistake 20). Both still raise with no context.
CREATE OR REPLACE FUNCTION public.app_enable_tenant_rls(target regclass) RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s
       USING (tenant_id = (SELECT app_require_tenant_id()))
       WITH CHECK (tenant_id = (SELECT app_require_tenant_id()))',
    target
  );
  EXECUTE format(
    'CREATE POLICY system_access ON %s TO comprobify_system, %I
       USING ((SELECT app_is_system()))
       WITH CHECK ((SELECT app_is_system()))',
    target,
    current_user
  );
END
$$;
--> statement-breakpoint

DO $$
DECLARE
  target regclass;
BEGIN
  FOR target IN SELECT polrelid::regclass FROM pg_policy WHERE polname = 'tenant_isolation' LOOP
    EXECUTE format(
      'ALTER POLICY tenant_isolation ON %s
         USING (tenant_id = (SELECT app_require_tenant_id()))
         WITH CHECK (tenant_id = (SELECT app_require_tenant_id()))',
      target
    );
    EXECUTE format(
      'CREATE POLICY system_access ON %s TO comprobify_system, %I
         USING ((SELECT app_is_system()))
         WITH CHECK ((SELECT app_is_system()))',
      target,
      current_user
    );
  END LOOP;
END
$$;
