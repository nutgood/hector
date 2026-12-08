GRANT SELECT (runner_id) ON providers TO hector_app;
--> statement-breakpoint
DROP POLICY providers_app_select ON providers;
--> statement-breakpoint
CREATE POLICY providers_app_select ON providers FOR SELECT TO hector_app USING (runner_id IS NULL OR EXISTS (SELECT 1 FROM runners WHERE runners.id = providers.runner_id AND runners.revoked_at IS NULL));
