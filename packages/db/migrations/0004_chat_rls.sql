-- rls: row level security, grants and policies for the chat tables and native_codes

ALTER TABLE "providers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "threads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "native_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT (id, name, kind, base_url, models, enabled, created_at) ON providers TO hector_app;
--> statement-breakpoint
CREATE POLICY providers_app_select ON providers FOR SELECT TO hector_app USING (true);
--> statement-breakpoint
GRANT INSERT, UPDATE, DELETE ON providers TO hector_app;
--> statement-breakpoint
CREATE POLICY providers_app_insert ON providers FOR INSERT TO hector_app WITH CHECK (hector_is_admin());
--> statement-breakpoint
CREATE POLICY providers_app_update ON providers FOR UPDATE TO hector_app USING (hector_is_admin()) WITH CHECK (hector_is_admin());
--> statement-breakpoint
CREATE POLICY providers_app_delete ON providers FOR DELETE TO hector_app USING (hector_is_admin());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON threads TO hector_app;
--> statement-breakpoint
CREATE POLICY threads_app_all ON threads FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON messages TO hector_app;
--> statement-breakpoint
CREATE POLICY messages_app_all ON messages FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON attachments TO hector_app;
--> statement-breakpoint
CREATE POLICY attachments_app_all ON attachments FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON providers TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON threads TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON messages TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON attachments TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON native_codes TO hector_auth;
--> statement-breakpoint
CREATE POLICY providers_auth_all ON providers FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY threads_auth_all ON threads FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY messages_auth_all ON messages FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY attachments_auth_all ON attachments FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY native_codes_auth_all ON native_codes FOR ALL TO hector_auth USING (true) WITH CHECK (true);
