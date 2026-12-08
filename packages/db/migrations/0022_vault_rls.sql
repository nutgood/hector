ALTER TABLE secrets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- value_enc is deliberately absent: only the auth pool (services/api/src/vault) may read or write secret values.
GRANT SELECT (id, owner_id, name, kind, allowed_hosts, integrations, created_at, rotated_at, last_used_at, revoked_at) ON secrets TO hector_app;
--> statement-breakpoint
CREATE POLICY secrets_app_select ON secrets FOR SELECT TO hector_app USING (owner_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON secrets TO hector_auth;
--> statement-breakpoint
CREATE POLICY secrets_auth_all ON secrets FOR ALL TO hector_auth USING (true) WITH CHECK (true);
