-- Close the Supabase auto-generated REST API over this schema.
--
-- Supabase runs PostgREST in front of every database and, out of the box,
-- grants its `anon` and `authenticated` roles full privileges on everything in
-- `public`. Tables created by a migration tool land there with row level
-- security switched OFF, so before this migration an unauthenticated caller
-- holding only the publishable anon key could SELECT, INSERT, UPDATE, DELETE
-- and TRUNCATE every table — volunteer names, dates of birth, home addresses,
-- phone numbers, password hashes, and the entire shift schedule.
--
-- This application never uses PostgREST. It talks to Postgres directly as the
-- table owner (`postgres`, which also has BYPASSRLS), so nothing here affects
-- it. Two independent locks, because one misconfiguration should not be enough:
--
--   1. Row level security ON with no policies — deny by default.
--   2. The privilege grants revoked outright.
--
-- Guarded by role-existence checks so this still applies cleanly to a plain
-- Postgres (local development, CI) where `anon` does not exist.

ALTER TABLE "auth_tokens" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "captain_scopes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "location_precincts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "locations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reminders_sent" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "volunteers" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['anon', 'authenticated']
  LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
      EXECUTE format('REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM %I', target);
      EXECUTE format('REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM %I', target);
      EXECUTE format('REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM %I', target);
      EXECUTE format('REVOKE USAGE ON SCHEMA public FROM %I', target);

      -- Anything added later is locked by default too, so a future migration
      -- cannot silently reopen the hole.
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', target);
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', target);
      EXECUTE format(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM %I', target);
    END IF;
  END LOOP;
END $$;
