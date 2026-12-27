ALTER TYPE "public"."auth_attempt_kind" ADD VALUE 'interest';--> statement-breakpoint
CREATE TABLE "poll_watcher_interests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text NOT NULL,
	"consent_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "poll_watcher_interests_email_unique" ON "poll_watcher_interests" USING btree ("email");
--> statement-breakpoint
-- Same defense-in-depth as the historical registration tables: server only.
ALTER TABLE "poll_watcher_interests" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "poll_watcher_interests" FROM PUBLIC;
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.poll_watcher_interests FROM %I', target);
    END IF;
  END LOOP;
END $$;