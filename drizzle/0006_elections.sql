-- Fresh installations only. Do not migrate a populated legacy deployment.

CREATE TYPE "public"."election_kind" AS ENUM('primary', 'general', 'municipal', 'special');--> statement-breakpoint

CREATE TABLE "elections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"kind" "election_kind" NOT NULL,
	"election_date" date NOT NULL,
	"early_voting_start" date,
	"early_voting_end" date,
	"early_voting_shifts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"election_day_shifts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"designation_deadline_early_voting" timestamp with time zone,
	"designation_deadline_election_day" timestamp with time zone,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint

CREATE UNIQUE INDEX "elections_slug_unique" ON "elections" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "elections_date_idx" ON "elections" USING btree ("election_date");--> statement-breakpoint

-- New table, so it needs its own RLS line: the privilege revocations from 0001
-- carry forward through ALTER DEFAULT PRIVILEGES, but row level security does
-- not. Without this the table is readable through Supabase's PostgREST layer.
ALTER TABLE "elections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "shifts" ADD COLUMN "election_id" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_election_id_elections_id_fk"
	FOREIGN KEY ("election_id") REFERENCES "public"."elections"("id")
	ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

DROP INDEX IF EXISTS "shifts_location_start_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_election_location_start_unique" ON "shifts" USING btree ("election_id","location_id","starts_at");--> statement-breakpoint
CREATE INDEX "shifts_election_idx" ON "shifts" USING btree ("election_id");
