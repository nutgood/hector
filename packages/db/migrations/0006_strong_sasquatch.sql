CREATE TABLE "memory_chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"ord" integer NOT NULL,
	"text" text NOT NULL,
	"tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', text)) STORED,
	"embedding" vector,
	"embedding_model" text,
	CONSTRAINT "memory_chunks_file_ord_key" UNIQUE("file_id","ord")
);
--> statement-breakpoint
CREATE TABLE "memory_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"scope" text NOT NULL,
	"owner_id" uuid,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"updated_via" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_files_scope_owner_path_key" UNIQUE NULLS NOT DISTINCT("scope","owner_id","path"),
	CONSTRAINT "memory_files_scope_check" CHECK ("memory_files"."scope" in ('personal', 'household')),
	CONSTRAINT "memory_files_updated_via_check" CHECK ("memory_files"."updated_via" in ('user', 'agent'))
);
--> statement-breakpoint
CREATE TABLE "memory_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"content" text NOT NULL,
	"author_id" uuid NOT NULL,
	"via" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memory_versions_file_version_key" UNIQUE("file_id","version"),
	CONSTRAINT "memory_versions_via_check" CHECK ("memory_versions"."via" in ('user', 'agent'))
);
--> statement-breakpoint
ALTER TABLE "memory_chunks" ADD CONSTRAINT "memory_chunks_file_id_memory_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."memory_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_files" ADD CONSTRAINT "memory_files_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_versions" ADD CONSTRAINT "memory_versions_file_id_memory_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."memory_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memory_chunks_tsv_idx" ON "memory_chunks" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "memory_files_scope_idx" ON "memory_files" USING btree ("scope","owner_id");