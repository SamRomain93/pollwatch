CREATE TABLE public.admin_mfa_factors (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  encrypted_seed text NOT NULL,
  last_step bigint NOT NULL CHECK (last_step >= 0),
  enrolled_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE public.admin_mfa_recovery_codes (
  user_id uuid NOT NULL REFERENCES public.admin_mfa_factors(user_id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  PRIMARY KEY (user_id, code_hash)
);
--> statement-breakpoint
CREATE TABLE public.admin_mfa_challenges (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  purpose text NOT NULL CHECK (purpose IN ('verify', 'enroll', 'replace')),
  pending_secret text,
  next_path text NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  expires_at timestamptz NOT NULL,
  CHECK ((purpose = 'verify') = (pending_secret IS NULL))
);
--> statement-breakpoint
CREATE TABLE public.admin_mfa_attempts (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL,
  attempts integer NOT NULL CHECK (attempts BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE public.admin_mfa_sessions (
  token_hash text PRIMARY KEY REFERENCES public.sessions(token_hash) ON DELETE CASCADE,
  role public.user_role NOT NULL CHECK (role IN ('owner', 'super', 'captain')),
  method text NOT NULL CHECK (method IN ('password', 'mfa'))
);
--> statement-breakpoint
ALTER TABLE public.admin_mfa_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_recovery_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_mfa_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.admin_mfa_factors, public.admin_mfa_recovery_codes,
  public.admin_mfa_challenges, public.admin_mfa_attempts, public.admin_mfa_sessions FROM PUBLIC;
--> statement-breakpoint
-- Revoke both full sessions and pending password proofs even when the account
-- change comes from a different writer (existing admin actions, scripts, etc.).
-- Keep established factors on demotion so later promotion never drops MFA.
CREATE FUNCTION public.revoke_auth_after_account_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.sessions WHERE user_id = NEW.id;
  DELETE FROM public.admin_mfa_challenges WHERE user_id = NEW.id;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER revoke_auth_after_account_change
AFTER UPDATE OF role, is_active, password_hash ON public.users
FOR EACH ROW
WHEN (OLD.role IS DISTINCT FROM NEW.role OR OLD.is_active IS DISTINCT FROM NEW.is_active
  OR OLD.password_hash IS DISTINCT FROM NEW.password_hash)
EXECUTE FUNCTION public.revoke_auth_after_account_change();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.revoke_auth_after_account_change() FROM PUBLIC;
--> statement-breakpoint
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.admin_mfa_factors, public.admin_mfa_recovery_codes, public.admin_mfa_challenges, public.admin_mfa_attempts, public.admin_mfa_sessions FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON FUNCTION public.revoke_auth_after_account_change() FROM %I', role_name);
    END IF;
  END LOOP;
END;
$$;
