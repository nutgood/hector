-- rls: session-context functions, row level security, grants and policies for hector_app and hector_auth

CREATE FUNCTION hector_uid() returns uuid language sql stable
  as $$ select nullif(current_setting('hector.user_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION hector_is_admin() returns boolean language sql stable
  as $$ select coalesce(current_setting('hector.user_role', true), '') = 'admin' $$;
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "passkeys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "recovery_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "session_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "invites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "webauthn_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "rate_buckets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO hector_app, hector_auth;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION hector_uid(), hector_is_admin() TO hector_app, hector_auth;
--> statement-breakpoint
GRANT SELECT, UPDATE (display_name, settings) ON users TO hector_app;
--> statement-breakpoint
CREATE POLICY users_app_select ON users FOR SELECT TO hector_app USING (id = hector_uid() OR hector_is_admin());
--> statement-breakpoint
CREATE POLICY users_app_update ON users FOR UPDATE TO hector_app USING (id = hector_uid()) WITH CHECK (id = hector_uid());
--> statement-breakpoint
GRANT SELECT, UPDATE (name), DELETE ON passkeys TO hector_app;
--> statement-breakpoint
CREATE POLICY passkeys_app_all ON passkeys FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, UPDATE (revoked_at, revoked_reason) ON devices TO hector_app;
--> statement-breakpoint
CREATE POLICY devices_app_all ON devices FOR ALL TO hector_app USING (user_id = hector_uid()) WITH CHECK (user_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (revoked_at) ON invites TO hector_app;
--> statement-breakpoint
CREATE POLICY invites_app_select ON invites FOR SELECT TO hector_app USING (hector_is_admin());
--> statement-breakpoint
CREATE POLICY invites_app_update ON invites FOR UPDATE TO hector_app USING (hector_is_admin()) WITH CHECK (hector_is_admin());
--> statement-breakpoint
CREATE POLICY invites_app_insert ON invites FOR INSERT TO hector_app WITH CHECK (hector_is_admin() AND created_by = hector_uid());
--> statement-breakpoint
GRANT SELECT ON audit_events TO hector_app;
--> statement-breakpoint
CREATE POLICY audit_events_app_select ON audit_events FOR SELECT TO hector_app USING (actor_user_id = hector_uid() OR subject_user_id = hector_uid() OR hector_is_admin());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON users TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON passkeys TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON recovery_codes TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON devices TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON session_tokens TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON invites TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON webauthn_challenges TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_buckets TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO hector_auth;
--> statement-breakpoint
CREATE POLICY users_auth_all ON users FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY passkeys_auth_all ON passkeys FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY recovery_codes_auth_all ON recovery_codes FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY devices_auth_all ON devices FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY session_tokens_auth_all ON session_tokens FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY invites_auth_all ON invites FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY webauthn_challenges_auth_all ON webauthn_challenges FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY rate_buckets_auth_all ON rate_buckets FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY audit_events_auth_all ON audit_events FOR ALL TO hector_auth USING (true) WITH CHECK (true);
