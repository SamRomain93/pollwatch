CREATE TABLE "admin_alerts" (
	"kind" text PRIMARY KEY NOT NULL,
	"last_sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmation_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmation_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmation_attempt_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "volunteers_confirmation_failed_idx" ON "volunteers" USING btree ("confirmation_failed_at");--> statement-breakpoint

-- Reachable through Supabase's PostgREST with the public anon key otherwise.
-- volunteers already has row level security; this new table needs it too.
ALTER TABLE "admin_alerts" ENABLE ROW LEVEL SECURITY;