-- ADR-011: Reportes avanzados goes back to coming soon before launch. Nothing checks its key yet,
-- so it was sold for nothing; Milestone 11 decides what it adds. Writing the catalog needs
-- system context (migration 0017).
SELECT set_config('app.rls_system', 'on', true);--> statement-breakpoint
UPDATE "modules" SET "status" = 'COMING_SOON', "updated_at" = now() WHERE "key" = 'ADVANCED_REPORTS' AND "status" = 'AVAILABLE';--> statement-breakpoint
SELECT set_config('app.rls_system', '', true);
