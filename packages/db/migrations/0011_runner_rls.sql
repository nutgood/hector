ALTER TABLE runners ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE runner_pairings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE approvals ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT (id, owner_id, name, kind, platform, version, capabilities, allowed_dirs, shared_with_household, last_seen_at, created_at, revoked_at, thread_id), UPDATE (name, shared_with_household, revoked_at) ON runners TO hector_app;
--> statement-breakpoint
CREATE POLICY runners_app_select ON runners FOR SELECT TO hector_app USING (owner_id = hector_uid() OR (shared_with_household AND hector_uid() IS NOT NULL));
--> statement-breakpoint
CREATE POLICY runners_app_update ON runners FOR UPDATE TO hector_app USING (owner_id = hector_uid()) WITH CHECK (owner_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON approvals TO hector_app;
--> statement-breakpoint
CREATE POLICY approvals_app_all ON approvals FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON runners, runner_pairings, approvals TO hector_auth;
--> statement-breakpoint
CREATE POLICY runners_auth_all ON runners FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY runner_pairings_auth_all ON runner_pairings FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY approvals_auth_all ON approvals FOR ALL TO hector_auth USING (true) WITH CHECK (true);
