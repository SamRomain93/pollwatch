CREATE TABLE "form_rejections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"form" text NOT NULL,
	"fields" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "form_rejections_form_idx" ON "form_rejections" USING btree ("form","created_at");--> statement-breakpoint

-- Reachable through Supabase's PostgREST with the public anon key otherwise.
ALTER TABLE "form_rejections" ENABLE ROW LEVEL SECURITY;
