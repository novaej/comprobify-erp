-- ADR-067: what the public API counts. A key's requests by day, kept 2 years and pruned only
-- through app_prune_api_key_usage; and the rate limiter's windows, unlogged because a crash
-- forgetting a minute's counts costs nothing.
CREATE TABLE "api_key_usage" (
	"tenant_id" uuid NOT NULL,
	"api_key_id" uuid NOT NULL,
	"day" date NOT NULL,
	"succeeded" integer DEFAULT 0 NOT NULL,
	"refused" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "api_key_usage_tenant_id_api_key_id_day_pk" PRIMARY KEY("tenant_id","api_key_id","day"),
	CONSTRAINT "api_key_usage_counts_check" CHECK (succeeded >= 0 AND refused >= 0 AND failed >= 0)
);
--> statement-breakpoint
CREATE UNLOGGED TABLE "api_rate_windows" (
	"tenant_id" uuid NOT NULL,
	"subject" uuid NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "api_rate_windows_tenant_id_subject_pk" PRIMARY KEY("tenant_id","subject")
);
--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_key_usage" ADD CONSTRAINT "api_key_usage_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
SELECT app_enable_tenant_rls('public.api_key_usage'::regclass);--> statement-breakpoint
SELECT app_enable_tenant_rls('public.api_rate_windows'::regclass);--> statement-breakpoint
CREATE FUNCTION public.app_prune_api_key_usage(p_cutoff date, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_api_key_usage needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > (now() - interval '2 years')::date THEN
    RAISE EXCEPTION 'API usage is kept 2 years' USING ERRCODE = '42501';
  END IF;
  DELETE FROM api_key_usage WHERE (tenant_id, api_key_id, day) IN (
    SELECT tenant_id, api_key_id, day FROM api_key_usage
    WHERE day < p_cutoff ORDER BY day LIMIT p_limit);
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_api_key_usage(date, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_api_key_usage(date, integer) TO comprobify_app, comprobify_system;
