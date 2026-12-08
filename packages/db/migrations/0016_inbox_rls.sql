ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE inbox_items ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE push_targets ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs, inbox_items, push_targets TO hector_app;
--> statement-breakpoint
CREATE POLICY jobs_app_all ON jobs FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
CREATE POLICY inbox_items_app_all ON inbox_items FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
CREATE POLICY push_targets_app_all ON push_targets FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid() AND EXISTS (SELECT 1 FROM devices WHERE devices.id = push_targets.device_id AND devices.user_id = hector_uid()));
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON jobs, inbox_items, push_targets TO hector_auth;
--> statement-breakpoint
CREATE POLICY jobs_auth_all ON jobs FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY inbox_items_auth_all ON inbox_items FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY push_targets_auth_all ON push_targets FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Devices are soft-revoked from several code paths, so the push-target cleanup lives in the database.
CREATE FUNCTION hector_drop_revoked_push_targets() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM push_targets WHERE device_id = NEW.id;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER devices_revoked_push_targets AFTER UPDATE OF revoked_at ON devices FOR EACH ROW WHEN (OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION hector_drop_revoked_push_targets();
