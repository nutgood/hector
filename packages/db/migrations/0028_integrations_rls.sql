ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE integration_versions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE integration_installs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON integrations TO hector_app;
--> statement-breakpoint
CREATE POLICY integrations_app_select ON integrations FOR SELECT TO hector_app USING (owner_id = hector_uid() OR (published AND hector_uid() IS NOT NULL));
--> statement-breakpoint
CREATE POLICY integrations_app_insert ON integrations FOR INSERT TO hector_app WITH CHECK (owner_id = hector_uid());
--> statement-breakpoint
CREATE POLICY integrations_app_update ON integrations FOR UPDATE TO hector_app USING (owner_id = hector_uid()) WITH CHECK (owner_id = hector_uid());
--> statement-breakpoint
CREATE POLICY integrations_app_delete ON integrations FOR DELETE TO hector_app USING (owner_id = hector_uid());
--> statement-breakpoint
-- versions are immutable: no UPDATE or DELETE grant; they go away only with their integration
GRANT SELECT, INSERT ON integration_versions TO hector_app;
--> statement-breakpoint
CREATE POLICY integration_versions_app_select ON integration_versions FOR SELECT TO hector_app USING (EXISTS (SELECT 1 FROM integrations i WHERE i.id = integration_versions.integration_id AND (i.owner_id = hector_uid() OR (i.published AND hector_uid() IS NOT NULL))));
--> statement-breakpoint
CREATE POLICY integration_versions_app_insert ON integration_versions FOR INSERT TO hector_app WITH CHECK (EXISTS (SELECT 1 FROM integrations i WHERE i.id = integration_versions.integration_id AND i.owner_id = hector_uid()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON integration_installs TO hector_app;
--> statement-breakpoint
CREATE POLICY integration_installs_app_select ON integration_installs FOR SELECT TO hector_app USING (user_id = hector_uid());
--> statement-breakpoint
CREATE POLICY integration_installs_app_delete ON integration_installs FOR DELETE TO hector_app USING (user_id = hector_uid());
--> statement-breakpoint
-- foreign keys bypass RLS, so installs also check the version is one the user can read
CREATE POLICY integration_installs_app_insert ON integration_installs FOR INSERT TO hector_app WITH CHECK (user_id = hector_uid() AND EXISTS (SELECT 1 FROM integration_versions v JOIN integrations i ON i.id = v.integration_id WHERE v.id = integration_installs.version_id AND i.id = integration_installs.integration_id AND (i.owner_id = hector_uid() OR i.published)));
--> statement-breakpoint
CREATE POLICY integration_installs_app_update ON integration_installs FOR UPDATE TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid() AND EXISTS (SELECT 1 FROM integration_versions v JOIN integrations i ON i.id = v.integration_id WHERE v.id = integration_installs.version_id AND i.id = integration_installs.integration_id AND (i.owner_id = hector_uid() OR i.published)));
--> statement-breakpoint
GRANT SELECT (integration_id) ON runners TO hector_app;
