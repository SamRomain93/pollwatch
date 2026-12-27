ALTER TABLE "reminders_sent" ADD COLUMN "provider_message_id" text;--> statement-breakpoint
CREATE INDEX "reminders_sent_provider_msg_idx" ON "reminders_sent" USING btree ("provider_message_id");