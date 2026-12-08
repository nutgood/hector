CREATE TABLE "pursuits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"goal" text NOT NULL,
	"why" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"parent_id" uuid,
	"depth" integer DEFAULT 0 NOT NULL,
	"thread_id" uuid,
	"runner_id" uuid,
	"model" text,
	"steps" integer DEFAULT 0 NOT NULL,
	"usage" jsonb DEFAULT '{"inputTokens":0,"outputTokens":0}'::jsonb NOT NULL,
	"deliverable_item_id" uuid,
	"stop_requested_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "pursuits_status_check" CHECK ("pursuits"."status" in ('queued', 'running', 'done', 'failed', 'stopped')),
	CONSTRAINT "pursuits_depth_check" CHECK ("pursuits"."depth" between 0 and 2)
);
--> statement-breakpoint
ALTER TABLE "pursuits" ADD CONSTRAINT "pursuits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pursuits" ADD CONSTRAINT "pursuits_parent_id_pursuits_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."pursuits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pursuits" ADD CONSTRAINT "pursuits_thread_id_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."threads"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pursuits" ADD CONSTRAINT "pursuits_runner_id_runners_id_fk" FOREIGN KEY ("runner_id") REFERENCES "public"."runners"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pursuits" ADD CONSTRAINT "pursuits_deliverable_item_id_inbox_items_id_fk" FOREIGN KEY ("deliverable_item_id") REFERENCES "public"."inbox_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pursuits_user_list_idx" ON "pursuits" USING btree ("user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "pursuits_queued_idx" ON "pursuits" USING btree ("created_at") WHERE "pursuits"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "pursuits_parent_id_idx" ON "pursuits" USING btree ("parent_id");