ALTER TABLE "volunteers" ADD COLUMN "confirmed_resident_voter" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmed_eligibility" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "served_before" boolean;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "prior_experience" text;