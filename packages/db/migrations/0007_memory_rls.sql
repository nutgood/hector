-- rls: grants and policies for the memory tables, and the nulls-not-distinct path uniqueness

CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
ALTER TABLE "memory_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "memory_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "memory_chunks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memory_files TO hector_app;
--> statement-breakpoint
CREATE POLICY memory_files_app_select ON memory_files FOR SELECT TO hector_app USING (scope = 'household' OR owner_id = hector_uid());
--> statement-breakpoint
CREATE POLICY memory_files_app_insert ON memory_files FOR INSERT TO hector_app WITH CHECK ((scope = 'personal' AND owner_id = hector_uid()) OR (scope = 'household' AND owner_id IS NULL));
--> statement-breakpoint
CREATE POLICY memory_files_app_update ON memory_files FOR UPDATE TO hector_app USING (scope = 'household' OR owner_id = hector_uid()) WITH CHECK (scope = 'household' OR owner_id = hector_uid());
--> statement-breakpoint
CREATE POLICY memory_files_app_delete ON memory_files FOR DELETE TO hector_app USING (scope = 'household' OR owner_id = hector_uid());
--> statement-breakpoint
GRANT SELECT, INSERT ON memory_versions TO hector_app;
--> statement-breakpoint
CREATE POLICY memory_versions_app_select ON memory_versions FOR SELECT TO hector_app USING (EXISTS (SELECT 1 FROM memory_files f WHERE f.id = memory_versions.file_id AND (f.scope = 'household' OR f.owner_id = hector_uid())));
--> statement-breakpoint
CREATE POLICY memory_versions_app_insert ON memory_versions FOR INSERT TO hector_app WITH CHECK (EXISTS (SELECT 1 FROM memory_files f WHERE f.id = memory_versions.file_id AND (f.scope = 'household' OR f.owner_id = hector_uid())));
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON memory_chunks TO hector_app;
--> statement-breakpoint
CREATE POLICY memory_chunks_app_select ON memory_chunks FOR SELECT TO hector_app USING (EXISTS (SELECT 1 FROM memory_files f WHERE f.id = memory_chunks.file_id AND (f.scope = 'household' OR f.owner_id = hector_uid())));
--> statement-breakpoint
CREATE POLICY memory_chunks_app_insert ON memory_chunks FOR INSERT TO hector_app WITH CHECK (EXISTS (SELECT 1 FROM memory_files f WHERE f.id = memory_chunks.file_id AND (f.scope = 'household' OR f.owner_id = hector_uid())));
--> statement-breakpoint
CREATE POLICY memory_chunks_app_delete ON memory_chunks FOR DELETE TO hector_app USING (EXISTS (SELECT 1 FROM memory_files f WHERE f.id = memory_chunks.file_id AND (f.scope = 'household' OR f.owner_id = hector_uid())));
--> statement-breakpoint
CREATE FUNCTION hector_display_name(uid uuid) returns text language sql stable security definer set search_path = public
  as $$ select display_name from public.users where id = uid $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION hector_display_name(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION hector_display_name(uuid) TO hector_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memory_files TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memory_versions TO hector_auth;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON memory_chunks TO hector_auth;
--> statement-breakpoint
CREATE POLICY memory_files_auth_all ON memory_files FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY memory_versions_auth_all ON memory_versions FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY memory_chunks_auth_all ON memory_chunks FOR ALL TO hector_auth USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE "memory_files" DROP CONSTRAINT "memory_files_scope_owner_path_key";
--> statement-breakpoint
ALTER TABLE "memory_files" ADD CONSTRAINT "memory_files_scope_owner_path_key" UNIQUE NULLS NOT DISTINCT ("scope", "owner_id", "path");
