-- ADR-070, ADR-074: an assistant's write is two steps. Its preview is stored here with the
-- validated input, which is the only thing its confirmation can run, once, within ten minutes.
-- Only the confirmation's outcome changes afterwards. The rows are pruned after 30 days, only
-- through app_prune_assistant_confirmations. The activity log names the assistant a person
-- acted through.
CREATE TABLE "assistant_confirmations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"action" text NOT NULL,
	"input" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"outcome" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_confirmations_action_check" CHECK (action IN ('invoice.issue', 'document.void', 'payment.record', 'stock.adjust'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_assistant" text;--> statement-breakpoint
ALTER TABLE "assistant_confirmations" ADD CONSTRAINT "assistant_confirmations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_confirmations" ADD CONSTRAINT "assistant_confirmations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_confirmations_created_idx" ON "assistant_confirmations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "assistant_confirmations_tenant_idx" ON "assistant_confirmations" USING btree ("tenant_id","id");
--> statement-breakpoint
SELECT app_enable_tenant_rls('public.assistant_confirmations'::regclass);--> statement-breakpoint
REVOKE UPDATE ON assistant_confirmations FROM comprobify_app, comprobify_system;--> statement-breakpoint
GRANT UPDATE (confirmed_at, outcome, result) ON assistant_confirmations TO comprobify_app, comprobify_system;--> statement-breakpoint
CREATE FUNCTION public.app_prune_assistant_confirmations(p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_assistant_confirmations needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > now() - interval '30 days' THEN
    RAISE EXCEPTION 'Assistant confirmations are kept 30 days' USING ERRCODE = '42501';
  END IF;
  DELETE FROM assistant_confirmations WHERE id IN (
    SELECT id FROM assistant_confirmations WHERE created_at < p_cutoff
    ORDER BY created_at LIMIT p_limit);
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_assistant_confirmations(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_assistant_confirmations(timestamptz, integer) TO comprobify_app, comprobify_system;
