-- ADR-065: one row per email sent for a company, for its owner and admins to read. A row only
-- loses its body (after 90 days) or gains a delivery status (Mailgun's webhook); anything else
-- raises (mistake 29). Rows go after 2 years, only through app_prune_email_log, in system context.
CREATE TABLE "email_log" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"recipient" text NOT NULL,
	"subject" text NOT NULL,
	"html" text,
	"body_text" text,
	"attachments" text[] DEFAULT '{}'::text[] NOT NULL,
	"outcome" text NOT NULL,
	"error" text,
	"document_id" uuid,
	"purchase_order_id" uuid,
	"delivery_status" text,
	"delivery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_log_kind_check" CHECK (kind IN ('verifyEmail', 'resetPassword', 'invitation', 'renewalDue', 'graceStarted', 'pastDue', 'movedToFree', 'paymentRepriced', 'renewalRepriced', 'paymentVerified', 'paymentRejected', 'documentRejected', 'documentSendFailed', 'documentOverdue', 'documentReissueSkipped', 'batchCompleted', 'certificateExpiring', 'certificateExpired', 'quotaNearing', 'quotaReached', 'priceRise', 'planContentLeaving', 'planLimitLowering', 'paymentReported', 'cardPaymentApplied', 'documentCopy', 'purchaseOrder')),
	CONSTRAINT "email_log_outcome_check" CHECK (outcome IN ('SENT', 'LOGGED', 'SKIPPED', 'FAILED')),
	CONSTRAINT "email_log_delivery_status_check" CHECK (delivery_status IS NULL OR delivery_status IN ('DELIVERED', 'BOUNCED', 'COMPLAINED'))
);
--> statement-breakpoint
CREATE INDEX "email_log_tenant_id" ON "email_log" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE INDEX "email_log_created_idx" ON "email_log" USING btree ("created_at");--> statement-breakpoint
SELECT app_enable_tenant_rls('public.email_log'::regclass);--> statement-breakpoint
CREATE FUNCTION public.app_protect_email_log() RETURNS trigger
  LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.html IS NOT NULL AND NEW.html IS DISTINCT FROM OLD.html)
    OR (NEW.body_text IS NOT NULL AND NEW.body_text IS DISTINCT FROM OLD.body_text)
    OR ROW(NEW.id, NEW.tenant_id, NEW.kind, NEW.recipient, NEW.subject, NEW.attachments,
      NEW.outcome, NEW.error, NEW.document_id, NEW.purchase_order_id, NEW.created_at)
      IS DISTINCT FROM ROW(OLD.id, OLD.tenant_id, OLD.kind, OLD.recipient, OLD.subject,
      OLD.attachments, OLD.outcome, OLD.error, OLD.document_id, OLD.purchase_order_id,
      OLD.created_at)
  THEN
    RAISE EXCEPTION 'An email log row only loses its body or gains a delivery status'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER email_log_protect BEFORE UPDATE ON email_log
  FOR EACH ROW EXECUTE FUNCTION public.app_protect_email_log();--> statement-breakpoint
CREATE FUNCTION public.app_prune_email_log(p_cutoff timestamptz, p_limit integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  pruned integer;
BEGIN
  IF NOT public.app_is_system() THEN
    RAISE EXCEPTION 'app_prune_email_log needs system context' USING ERRCODE = '42501';
  END IF;
  IF p_cutoff > now() - interval '2 years' THEN
    RAISE EXCEPTION 'The email log is kept 2 years' USING ERRCODE = '42501';
  END IF;
  DELETE FROM email_log WHERE id IN (
    SELECT id FROM email_log WHERE created_at < p_cutoff ORDER BY created_at LIMIT p_limit);
  GET DIAGNOSTICS pruned = ROW_COUNT;
  RETURN pruned;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_prune_email_log(timestamptz, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_prune_email_log(timestamptz, integer) TO comprobify_app, comprobify_system;
