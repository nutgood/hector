ALTER TABLE "runners" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "runners" ADD COLUMN "pooled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runners" ADD CONSTRAINT "runners_pool_or_owner_check" CHECK ("runners"."owner_id" is not null or "runners"."pooled_at" is not null);