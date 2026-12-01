-- ADR-055: the overdue notice now carries a count of documents. The ones already sent told of one
-- each. Reading notifications' rows needs system context (mistake 20).
SELECT set_config('app.rls_system', 'on', true);--> statement-breakpoint
UPDATE "notifications" SET "params" = "params" || '{"count": "1"}'::jsonb WHERE "type" = 'DOCUMENT_OVERDUE' AND NOT ("params" ? 'count');--> statement-breakpoint
SELECT set_config('app.rls_system', '', true);
