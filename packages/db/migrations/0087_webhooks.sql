-- ADR-069: outbound webhooks. A company's endpoints, the events written with the change that
-- caused them, a delivery per event and endpoint, and each try. The log is pruned after 30 days,
-- only through app_prune_webhooks. The audit CHECK is re-added over a table with rows, which
-- Postgres validates with a query: system context (mistake 20).
SELECT set_config('app.rls_system', 'on', true);--> statement-breakpoint
CREATE TABLE "webhook_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"delivery_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"outcome" text NOT NULL,
	"http_status" integer,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_attempts_outcome_check" CHECK (outcome IN ('DELIVERED', 'HTTP_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'ADDRESS_REFUSED')),
	CONSTRAINT "webhook_attempts_attempt_check" CHECK (attempt >= 1 AND duration_ms >= 0)
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_outcome" text,
	"last_http_status" integer,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_deliveries_status_check" CHECK (status IN ('PENDING', 'DELIVERED', 'FAILED', 'CANCELLED')),
	CONSTRAINT "webhook_deliveries_outcome_check" CHECK (last_outcome IS NULL OR last_outcome IN ('DELIVERED', 'HTTP_ERROR', 'TIMEOUT', 'NETWORK_ERROR', 'ADDRESS_REFUSED')),
	CONSTRAINT "webhook_deliveries_attempts_check" CHECK (attempts >= 0)
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"events" text[] NOT NULL,
	"secret" text NOT NULL,
	"previous_secret" text,
	"previous_secret_until" timestamp with time zone,
	"active" boolean DEFAULT true NOT NULL,
	"disabled_reason" text,
	"failing_since" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "webhook_endpoints_url_check" CHECK (url ~ '^https://' AND length(url) <= 2000),
	CONSTRAINT "webhook_endpoints_description_check" CHECK (description IS NULL OR length(description) BETWEEN 1 AND 200),
	CONSTRAINT "webhook_endpoints_events_check" CHECK (cardinality(events) > 0 AND events <@ ARRAY['document.authorized', 'document.not_authorized', 'document.returned', 'document.voided', 'document.reissued', 'document.email_delivered', 'document.email_bounced', 'batch.completed']::text[]),
	CONSTRAINT "webhook_endpoints_disabled_reason_check" CHECK (disabled_reason IS NULL OR disabled_reason IN ('MANUAL', 'FAILING')),
	CONSTRAINT "webhook_endpoints_active_check" CHECK (active = (disabled_reason IS NULL)),
	CONSTRAINT "webhook_endpoints_previous_check" CHECK ((previous_secret IS NULL) = (previous_secret_until IS NULL))
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_events_type_check" CHECK (type IN ('document.authorized', 'document.not_authorized', 'document.returned', 'document.voided', 'document.reissued', 'document.email_delivered', 'document.email_bounced', 'batch.completed', 'webhook.test'))
);
--> statement-breakpoint
ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_action_check";--> statement-breakpoint
ALTER TABLE "webhook_attempts" ADD CONSTRAINT "webhook_attempts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_attempts" ADD CONSTRAINT "webhook_attempts_delivery_id_webhook_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."webhook_deliveries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_id_webhook_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."webhook_events"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "webhook_attempts_delivery_idx" ON "webhook_attempts" USING btree ("delivery_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_endpoint_idx" ON "webhook_deliveries" USING btree ("tenant_id","endpoint_id","id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_event_idx" ON "webhook_deliveries" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "webhook_endpoints_tenant_id" ON "webhook_endpoints" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE INDEX "webhook_events_created_idx" ON "webhook_events" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_action_check" CHECK (action IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'webhook_endpoint.created', 'webhook_endpoint.updated', 'webhook_endpoint.secret_rotated', 'webhook_endpoint.enabled', 'webhook_endpoint.disabled', 'webhook_endpoint.removed', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary', 'document.voided', 'stock.adjusted', 'stock.opening_set', 'stock.opening_imported', 'stock.counted', 'product.created', 'product.updated', 'product.active_changed', 'product.imported', 'client.created', 'client.updated', 'client.active_changed', 'client.imported', 'provider.created', 'provider.updated', 'provider.active_changed', 'purchase_order.cancelled', 'sale_order.cancelled', 'sale_order.invoiced', 'receivable.payment_recorded', 'receivable.payment_voided', 'bulk.batch_started', 'data.exported'));--> statement-breakpoint
SELECT app_enable_tenant_rls('public.webhook_endpoints'::regclass);--> statement-breakpoint
SELECT app_enable_tenant_rls('public.webhook_events'::regclass);--> statement-breakpoint
SELECT app_enable_tenant_rls('public.webhook_deliveries'::regclass);--> statement-breakpoint
SELECT app_enable_tenant_rls('public.webhook_attempts'::regclass);--> statement-breakpoint
-- An event's body is what every endpoint was sent, and a try is what happened: neither changes.
REVOKE UPDATE ON webhook_events, webhook_attempts FROM comprobify_app, comprobify_system;--> statement-breakpoint
CREATE FUNCTION public.app_prune_webhooks(p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  events uuid[];
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_webhooks needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > now() - interval '30 days' THEN
    RAISE EXCEPTION 'The webhook delivery log is kept 30 days' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(id) INTO events FROM (
    SELECT id FROM webhook_events WHERE created_at < p_cutoff ORDER BY created_at LIMIT p_limit) old;
  IF events IS NULL THEN
    RETURN 0;
  END IF;
  DELETE FROM webhook_attempts WHERE delivery_id IN (
    SELECT id FROM webhook_deliveries WHERE event_id = ANY(events));
  DELETE FROM webhook_deliveries WHERE event_id = ANY(events);
  DELETE FROM webhook_events WHERE id = ANY(events);
  RETURN cardinality(events);
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_webhooks(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_webhooks(timestamptz, integer) TO comprobify_app, comprobify_system;--> statement-breakpoint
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
      WHERE occurred_at < p_cutoff AND action IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'webhook_endpoint.created', 'webhook_endpoint.updated', 'webhook_endpoint.secret_rotated', 'webhook_endpoint.enabled', 'webhook_endpoint.disabled', 'webhook_endpoint.removed', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSIF p_category = 'OPERATIONS' THEN
    IF p_cutoff > now() - interval '7 years' THEN
      RAISE EXCEPTION 'Operations events are kept 7 years' USING ERRCODE = '42501';
    END IF;
    DELETE FROM audit_events WHERE id IN (
      SELECT id FROM audit_events
      WHERE occurred_at < p_cutoff AND action NOT IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'api_key.created', 'api_key.revoked', 'webhook_endpoint.created', 'webhook_endpoint.updated', 'webhook_endpoint.secret_rotated', 'webhook_endpoint.enabled', 'webhook_endpoint.disabled', 'webhook_endpoint.removed', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown audit category %', p_category USING ERRCODE = '22023';
  END IF;
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
SELECT set_config('app.rls_system', '', true);
