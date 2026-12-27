ALTER TABLE "volunteers" ADD COLUMN "confirmation_message_id" text;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmation_delivery_status" text;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "confirmation_checked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "volunteers_confirmation_status_idx" ON "volunteers" USING btree ("confirmation_delivery_status");