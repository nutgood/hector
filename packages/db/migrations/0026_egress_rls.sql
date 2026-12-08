ALTER TABLE egress_tokens ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON egress_tokens TO hector_auth;
--> statement-breakpoint
CREATE POLICY egress_tokens_auth_all ON egress_tokens FOR ALL TO hector_auth USING (true) WITH CHECK (true);
