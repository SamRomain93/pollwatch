CREATE TYPE "public"."auth_attempt_kind" AS ENUM('sign_in', 'register', 'activate');--> statement-breakpoint
CREATE TABLE "auth_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "auth_attempt_kind" NOT NULL,
	"identifier" text,
	"ip_hash" text NOT NULL,
	"succeeded" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_attempts_ip_idx" ON "auth_attempts" USING btree ("kind","ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "auth_attempts_identity_idx" ON "auth_attempts" USING btree ("kind","identifier","ip_hash","created_at");--> statement-breakpoint
CREATE INDEX "auth_attempts_created_idx" ON "auth_attempts" USING btree ("created_at");--> statement-breakpoint
-- Row level security is NOT inherited by new tables — only the privilege
-- grants are, via the ALTER DEFAULT PRIVILEGES in 0001. Every future table in
-- this schema needs its own line like this one, or it lands readable by
-- Supabase's PostgREST layer.
ALTER TABLE "auth_attempts" ENABLE ROW LEVEL SECURITY;
