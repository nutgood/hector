ALTER TABLE "runners" ADD COLUMN "mcp_tools" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
GRANT SELECT (mcp_tools) ON runners TO hector_app;