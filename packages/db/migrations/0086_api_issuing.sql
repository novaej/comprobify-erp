-- ADR-067, ADR-068: issuing through the API. The activity log names the key that acted, and a
-- POST's answer is kept 24 hours for its Idempotency-Key, pruned only through
-- app_prune_api_idempotency. The foreign key and CHECK on audit_events, a table with rows, are
-- validated by a query: system context (mistake 20).
SELECT set_config('app.rls_system', 'on', true);--> statement-breakpoint
CREATE TABLE "api_idempotency" (
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"status" integer,
	"body" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_idempotency_tenant_id_key_pk" PRIMARY KEY("tenant_id","key"),
	CONSTRAINT "api_idempotency_key_check" CHECK (length(key) BETWEEN 1 AND 100),
	CONSTRAINT "api_idempotency_hash_check" CHECK (request_hash ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_api_key_id" uuid;--> statement-breakpoint
ALTER TABLE "api_idempotency" ADD CONSTRAINT "api_idempotency_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_idempotency_created_idx" ON "api_idempotency" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_api_key_id_api_keys_id_fk" FOREIGN KEY ("actor_api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_one_actor_check" CHECK (actor_user_id IS NULL OR actor_api_key_id IS NULL);--> statement-breakpoint
SELECT app_enable_tenant_rls('public.api_idempotency'::regclass);--> statement-breakpoint
CREATE FUNCTION public.app_prune_api_idempotency(p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_api_idempotency needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > now() - interval '24 hours' THEN
    RAISE EXCEPTION 'An idempotent answer is kept 24 hours' USING ERRCODE = '42501';
  END IF;
  DELETE FROM api_idempotency WHERE (tenant_id, key) IN (
    SELECT tenant_id, key FROM api_idempotency
    WHERE created_at < p_cutoff ORDER BY created_at LIMIT p_limit);
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_api_idempotency(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_api_idempotency(timestamptz, integer) TO comprobify_app, comprobify_system;--> statement-breakpoint
SELECT set_config('app.rls_system', '', true);
