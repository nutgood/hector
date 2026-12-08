ALTER TABLE "inbox_items" ADD COLUMN "attachment_ids" uuid[];--> statement-breakpoint
ALTER TABLE "pursuits" ADD COLUMN "created_tainted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "pursuits" ADD COLUMN "deadline_at" timestamp with time zone;