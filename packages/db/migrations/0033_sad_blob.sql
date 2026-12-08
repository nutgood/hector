ALTER TABLE "oauth_states" ADD COLUMN "start_token_hash" "bytea";--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_start_token_hash_unique" UNIQUE("start_token_hash");