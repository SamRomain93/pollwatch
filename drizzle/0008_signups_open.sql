ALTER TABLE "elections" ADD COLUMN "shift_signups_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "elections" ADD COLUMN "signups_closed_note" text;