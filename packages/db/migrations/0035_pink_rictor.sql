ALTER TABLE "providers" ADD COLUMN "models_auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "providers" ADD COLUMN "source" text DEFAULT 'ui' NOT NULL;--> statement-breakpoint
ALTER TABLE "providers" ADD CONSTRAINT "providers_source_check" CHECK ("providers"."source" in ('ui', 'config'));