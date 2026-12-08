ALTER TABLE pursuits ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON pursuits TO hector_app;
--> statement-breakpoint
CREATE POLICY pursuits_app_all ON pursuits FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON pursuits TO hector_auth;
--> statement-breakpoint
CREATE POLICY pursuits_auth_all ON pursuits FOR ALL TO hector_auth USING (true) WITH CHECK (true);
