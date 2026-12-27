CREATE TABLE "cron_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job" text NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ok" boolean NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "cron_runs_job_idx" ON "cron_runs" USING btree ("job","ran_at");--> statement-breakpoint

-- Reachable through Supabase's PostgREST with the public anon key otherwise.
-- This one is only operational counts, but "only counts" is how the last hole
-- started, and a new table without RLS is the exact thing npm run check exists
-- to catch.
ALTER TABLE "cron_runs" ENABLE ROW LEVEL SECURITY;
