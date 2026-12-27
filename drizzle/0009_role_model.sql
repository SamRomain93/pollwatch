-- Four ranks: volunteer, captain, super, owner.
--
-- Drops the unused 'rec' tier, renames 'city_captain' to 'captain', and adds
-- 'owner'. Postgres has no ALTER TYPE ... DROP VALUE, so the type is replaced
-- rather than edited.
--
-- The replacement is also why this file does not use ALTER TYPE ... ADD VALUE
-- for 'owner': drizzle replays every pending migration inside ONE transaction,
-- and a label added by ADD VALUE cannot be used in that same transaction
-- (Postgres 55P04). A freshly CREATEd type has no such restriction.
--
-- users.role is currently the only column of this type. The unguarded DROP TYPE
-- at the end is the assertion: if anything else depends on the old type — a view
-- or function added by hand in the Supabase SQL editor — this aborts and the
-- whole migration rolls back rather than half-applying.

-- Abort on any label without a mapping, not just 'rec'. A stray account from a
-- dev or staging database gets reassigned by hand rather than silently
-- downgraded to volunteer.
DO $$
DECLARE unmapped int;
BEGIN
  SELECT count(*) INTO unmapped FROM "users"
   WHERE "role"::text NOT IN ('volunteer', 'city_captain', 'super');
  IF unmapped > 0 THEN
    RAISE EXCEPTION 'user_role: % account(s) hold a role with no mapping; reassign them before migrating', unmapped;
  END IF;
END $$;--> statement-breakpoint

-- The column default is a stored constant of the OLD type and there is no
-- enum-to-enum cast, so leaving it in place fails with
-- 'default for column "role" cannot be cast automatically'.
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;--> statement-breakpoint

ALTER TYPE "public"."user_role" RENAME TO "user_role_old";--> statement-breakpoint

CREATE TYPE "public"."user_role" AS ENUM('volunteer', 'captain', 'super', 'owner');--> statement-breakpoint

-- Map the legacy role when casting the enum.
ALTER TABLE "users" ALTER COLUMN "role" SET DATA TYPE "public"."user_role"
  USING (CASE "role"::text WHEN 'city_captain' THEN 'captain' ELSE "role"::text END)::"public"."user_role";--> statement-breakpoint

ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'volunteer';--> statement-breakpoint

DROP TYPE "public"."user_role_old";--> statement-breakpoint

-- "At most one owner" as a database invariant rather than a convention: every
-- indexed row has the same value, so uniqueness permits only one. Belt and
-- braces against a bug in the user-management UI.
CREATE UNIQUE INDEX "users_single_owner" ON "users" (("role")) WHERE "role" = 'owner';
