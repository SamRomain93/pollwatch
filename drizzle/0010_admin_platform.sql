-- Tables and constraints the tiered admin model needs.
--
-- Two new tables (site_content, admin_audit), three constraints that encode
-- invariants previously asserted only in comments, and two functional indexes
-- that keep city-scoped queries from sequential-scanning.

CREATE TABLE "admin_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" uuid,
	"actor_username" text NOT NULL,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"subject_type" text,
	"subject_id" uuid,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_content" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admin_audit" ADD CONSTRAINT "admin_audit_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_content" ADD CONSTRAINT "site_content_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_created_idx" ON "admin_audit" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "admin_audit_actor_idx" ON "admin_audit" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "admin_audit_subject_idx" ON "admin_audit" USING btree ("subject_id");--> statement-breakpoint

-- Both new tables are reachable through Supabase's PostgREST endpoint with the
-- public anon key unless RLS is on. drizzle/0001_lock_down_public_api.sql
-- closed that for every table existing at the time; these two are new.
-- admin_audit in particular would otherwise publish who administers this site.
ALTER TABLE "admin_audit" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "site_content" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- A captain_scopes row grants one thing: a city, a location, or a precinct.
-- A row with two set would widen a captain's reach past what the scope editor
-- displays, which is the kind of gap nobody notices until it is abused. The
-- schema has asserted this in a comment since it was written; now the database
-- does.
DELETE FROM "captain_scopes" WHERE num_nonnulls("city", "location_id", "precinct") <> 1;--> statement-breakpoint
ALTER TABLE "captain_scopes" ADD CONSTRAINT "captain_scopes_exactly_one"
  CHECK (num_nonnulls("city", "location_id", "precinct") = 1);--> statement-breakpoint

-- Granting the same city to the same captain twice is meaningless and makes the
-- scope editor's "remove" ambiguous. Partial indexes because two NULLs are not
-- equal in Postgres, so a plain unique index would not constrain anything.
--
-- Duplicates have to go first or the index cannot be built. Cities are compared
-- case- and whitespace-insensitively, matching how the scope predicate compares
-- them — so 'Exampleton' and 'exampleton ' are the same grant, and the older row wins.
DELETE FROM "captain_scopes" a USING "captain_scopes" b
 WHERE a."city" IS NOT NULL AND b."city" IS NOT NULL
   AND a."user_id" = b."user_id"
   AND lower(btrim(a."city")) = lower(btrim(b."city"))
   AND (a."created_at", a."id") > (b."created_at", b."id");--> statement-breakpoint
DELETE FROM "captain_scopes" a USING "captain_scopes" b
 WHERE a."location_id" IS NOT NULL AND a."location_id" = b."location_id"
   AND a."user_id" = b."user_id" AND (a."created_at", a."id") > (b."created_at", b."id");--> statement-breakpoint
DELETE FROM "captain_scopes" a USING "captain_scopes" b
 WHERE a."precinct" IS NOT NULL AND a."precinct" = b."precinct"
   AND a."user_id" = b."user_id" AND (a."created_at", a."id") > (b."created_at", b."id");--> statement-breakpoint
CREATE UNIQUE INDEX "captain_scopes_city_unique" ON "captain_scopes" ("user_id", lower(btrim("city"))) WHERE "city" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "captain_scopes_location_unique" ON "captain_scopes" ("user_id", "location_id") WHERE "location_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "captain_scopes_precinct_unique" ON "captain_scopes" ("user_id", "precinct") WHERE "precinct" IS NOT NULL;--> statement-breakpoint

-- auth_tokens.volunteer_id / user_id: "exactly one of these is set" is stated in
-- the schema comment and enforced nowhere. completeReset prefers user_id when
-- both are present, so a row with both would reset an account other than the one
-- the link was issued for. Any existing row violating this is already broken —
-- it cannot resolve to a single account — so it is removed rather than migrated.
DELETE FROM "auth_tokens" WHERE num_nonnulls("volunteer_id", "user_id") <> 1;--> statement-breakpoint
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_exactly_one_owner"
  CHECK (num_nonnulls("volunteer_id", "user_id") = 1);--> statement-breakpoint

-- Match the query’s normalized city expression so the index can be used.
CREATE INDEX "volunteers_city_lower_idx" ON "volunteers" (lower(btrim("city")));--> statement-breakpoint
CREATE INDEX "locations_city_lower_idx" ON "locations" (lower(btrim("city")));--> statement-breakpoint

-- Last, and deliberately so. A label added by ALTER TYPE ... ADD VALUE cannot be
-- used in the transaction that adds it (Postgres 55P04), and drizzle replays all
-- pending migrations in a single transaction. Nothing in this file uses it; the
-- application starts emitting it after the migration commits.
--
-- IF NOT EXISTS is load-bearing, not defensive habit. Postgres cannot remove an
-- enum label, so this is the one statement the rollback file genuinely cannot
-- undo. Without IF NOT EXISTS, rolling back and then re-applying fails with
-- 'enum label "admin_invite" already exists' — which is a migration you can run
-- exactly once, discovered only at the moment you are trying to recover.
ALTER TYPE "public"."token_purpose" ADD VALUE IF NOT EXISTS 'admin_invite';
