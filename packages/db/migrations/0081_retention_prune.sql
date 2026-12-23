-- ADR-064: in-app notifications are kept 180 days and the activity log 2 years (ACCOUNT) or 7
-- (OPERATIONS). Owned by the owner role, which may delete; the app role may only call them, in
-- system context, and each refuses a cutoff more recent than its period. The audit function's
-- body is generated from the ACCOUNT actions (auditPruneFunctionBody); a test compares them.
CREATE INDEX "audit_events_occurred_idx" ON "audit_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "notifications_created_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE FUNCTION public.app_prune_notifications(p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
  platform_pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_notifications needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > now() - interval '180 days' THEN
    RAISE EXCEPTION 'Notifications are kept 180 days' USING ERRCODE = '42501';
  END IF;
  -- A company's, then the platform's, each with its receipts: one statement each, so the foreign
  -- keys are checked once both deletes are done.
  WITH doomed AS (
    SELECT id FROM notifications WHERE created_at < p_cutoff ORDER BY created_at LIMIT p_limit
  ), receipts AS (
    DELETE FROM notification_receipts WHERE notification_id IN (SELECT id FROM doomed)
  )
  DELETE FROM notifications WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS pruned = ROW_COUNT;
  WITH doomed AS (
    SELECT id FROM platform_notifications WHERE created_at < p_cutoff ORDER BY created_at
    LIMIT p_limit
  ), receipts AS (
    DELETE FROM platform_notification_receipts WHERE notification_id IN (SELECT id FROM doomed)
  )
  DELETE FROM platform_notifications WHERE id IN (SELECT id FROM doomed);
  GET DIAGNOSTICS platform_pruned = ROW_COUNT;
  RETURN pruned + platform_pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_notifications(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_notifications(timestamptz, integer) TO comprobify_app, comprobify_system;--> statement-breakpoint
CREATE FUNCTION public.app_prune_audit_events(p_category text, p_cutoff timestamptz, p_limit integer) RETURNS integer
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
      WHERE occurred_at < p_cutoff AND action IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSIF p_category = 'OPERATIONS' THEN
    IF p_cutoff > now() - interval '7 years' THEN
      RAISE EXCEPTION 'Operations events are kept 7 years' USING ERRCODE = '42501';
    END IF;
    DELETE FROM audit_events WHERE id IN (
      SELECT id FROM audit_events
      WHERE occurred_at < p_cutoff AND action NOT IN ('organization.created', 'organization.went_live', 'organization.imported', 'organization.twin_reset', 'organization.two_factor_requirement_changed', 'organization.settings_changed', 'branch.created', 'branch.updated', 'issue_point.created', 'issue_point.document_types_changed', 'issue_point.paused_changed', 'sequence.starting_set', 'certificate.uploaded', 'member.invited', 'member.invitation_revoked', 'member.joined', 'member.role_changed', 'member.removed', 'member.ownership_transferred', 'member.issue_points_changed', 'agreements.accepted', 'session.started', 'subscription.plan_changed', 'subscription.billing_changed', 'subscription.price_changed', 'subscription.module_added', 'subscription.module_removed', 'subscription.limit_set', 'subscription.limit_cleared', 'entitlements.override_set', 'entitlements.override_cleared', 'payment.created', 'payment.reported', 'payment.cancelled', 'payment.verified', 'payment.rejected', 'payment.refunded', 'subscription.change_scheduled', 'subscription.cancelled', 'subscription.resumed', 'organization.suspended', 'organization.reactivated', 'subscription.renewal_due', 'subscription.grace_started', 'subscription.past_due', 'subscription.moved_to_free', 'payment.card_duplicate', 'payment.invoiced', 'payment.invoice_waived', 'payment.card_resolved', 'payment.repriced', 'subscription.custom_billing_started', 'subscription.moved_to_custom', 'subscription.module_complimentary')
      ORDER BY occurred_at LIMIT p_limit);
  ELSE
    RAISE EXCEPTION 'Unknown audit category %', p_category USING ERRCODE = '22023';
  END IF;
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_audit_events(text, timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_audit_events(text, timestamptz, integer) TO comprobify_app, comprobify_system;
