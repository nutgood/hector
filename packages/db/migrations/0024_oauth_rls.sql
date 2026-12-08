ALTER TABLE oauth_states ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON oauth_states TO hector_auth;
--> statement-breakpoint
CREATE POLICY oauth_states_auth_all ON oauth_states FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT (needs_reconnect) ON secrets TO hector_app;
