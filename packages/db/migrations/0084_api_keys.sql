-- ADR-068: a company's keys for the public API. The audit CHECK is re-added over a table with
-- rows, which Postgres validates with a query: system context (mistake 20).
SELECT set_config('app.rls_system', 'on', true);--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"hash" text NOT NULL,
	"scopes" text[] NOT NULL,
	"issue_point_ids" uuid[],
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	CONSTRAINT "api_keys_name_check" CHECK (length(name) BETWEEN 1 AND 80),
	CONSTRAINT "api_keys_prefix_check" CHECK (prefix ~ '^cpk_(live|test)_[0-9A-Za-z]{3}$'),
	CONSTRAINT "api_keys_hash_check" CHECK (hash ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "api_keys_scopes_check" CHECK (cardinality(scopes) > 0),
	CONSTRAINT "api_keys_revoked_check" CHECK ((revoked_at IS NULL) = (revoked_by IS NULL))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_action_check";--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_hash_idx" ON "api_keys" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "api_keys_tenant_id" ON "api_keys" USING btree ("tenant_id","id");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_check" CHECK (action IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary', 'document.voided', 'stock.adjusted', 'stock.opening_set', 'stock.opening_imported', 'stock.counted', 'product.created', 'product.updated', 'product.active_changed', 'product.imported', 'client.created', 'client.updated', 'client.active_changed', 'client.imported', 'provider.created', 'provider.updated', 'provider.active_changed', 'purchase_order.cancelled', 'sale_order.cancelled', 'sale_order.invoiced', 'receivable.payment_recorded', 'receivable.payment_voided', 'bulk.batch_started', 'data.exported'));--> statement-breakpoint
SELECT app_enable_tenant_rls('public.api_keys'::regclass);--> statement-breakpoint
-- A key is never edited or deleted: it records when it was last used, and is revoked once (rule 12).
REVOKE UPDATE ON api_keys FROM comprobify_app, comprobify_system;--> statement-breakpoint
GRANT UPDATE (last_used_at, revoked_at, revoked_by) ON api_keys TO comprobify_app, comprobify_system;--> statement-breakpoint
CREATE FUNCTION public.app_protect_api_key() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.revoked_at IS NOT NULL
    AND ROW(NEW.revoked_at, NEW.revoked_by) IS DISTINCT FROM ROW(OLD.revoked_at, OLD.revoked_by)
  THEN
    RAISE EXCEPTION 'A revoked API key stays revoked' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER api_keys_protect BEFORE UPDATE ON api_keys
  FOR EACH ROW EXECUTE FUNCTION public.app_protect_api_key();--> statement-breakpoint
-- A request carries only its key, so its company is found before any tenant context exists. This
-- reads one row by hash in system context, puts the caller's context back before returning (an
-- error rolls the setting back with the transaction), and gives back the key's id and company and
-- nothing else: an active, unexpired key, or no row.
CREATE FUNCTION public.app_resolve_api_key(p_hash text)
  RETURNS TABLE (key_id uuid, key_tenant_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  previous text := COALESCE(current_setting('app.rls_system', true), '');
BEGIN
  PERFORM set_config('app.rls_system', 'on', true);
  RETURN QUERY
    SELECT k.id, k.tenant_id FROM api_keys k
    WHERE k.hash = p_hash AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now());
  PERFORM set_config('app.rls_system', previous, true);
END;
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION public.app_resolve_api_key(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_resolve_api_key(text) TO comprobify_app, comprobify_system;--> statement-breakpoint
-- The new ACCOUNT actions join the prune's list, generated by auditPruneFunctionBody; left out,
-- they would be kept the operations' 7 years instead of 2 (ADR-064). Grants stay with the function.
CREATE OR REPLACE FUNCTION public.app_prune_audit_events(p_category text, p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_audit_events needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_category = 'ACCOUNT' THEN
    IF p_cutoff > now() - interval '2 years' THEN
      RAISE EXCEPTION 'Account events are kept 2 years' USING ERRCODE = '42501';
    END IF;
    DELETE FROM audit_events WHERE id IN (
      SELECT id FROM audit_events
      WHERE occurred_at < p_cutoff AND action IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSIF p_category = 'OPERATIONS' THEN
    IF p_cutoff > now() - interval '7 years' THEN
      RAISE EXCEPTION 'Operations events are kept 7 years' USING ERRCODE = '42501';
    END IF;
    DELETE FROM audit_events WHERE id IN (
      SELECT id FROM audit_events
      WHERE occurred_at < p_cutoff AND action NOT IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown audit category %', p_category USING ERRCODE = '22023';
  END IF;
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
SELECT set_config('app.rls_system', '', true);
