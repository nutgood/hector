-- settings_rls: instance_settings readable by everyone, writable by admins; full access for hector_auth
ALTER TABLE "instance_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON instance_settings TO hector_app;
--> statement-breakpoint
CREATE POLICY instance_settings_app_select ON instance_settings FOR SELECT TO hector_app USING (true);
--> statement-breakpoint
CREATE POLICY instance_settings_app_insert ON instance_settings FOR INSERT TO hector_app WITH CHECK (hector_is_admin());
--> statement-breakpoint
CREATE POLICY instance_settings_app_update ON instance_settings FOR UPDATE TO hector_app USING (hector_is_admin()) WITH CHECK (hector_is_admin());
--> statement-breakpoint
CREATE POLICY instance_settings_app_delete ON instance_settings FOR DELETE TO hector_app USING (hector_is_admin());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON instance_settings TO hector_auth;
--> statement-breakpoint
CREATE POLICY instance_settings_auth_all ON instance_settings FOR ALL TO hector_auth USING (true) WITH CHECK (true);
