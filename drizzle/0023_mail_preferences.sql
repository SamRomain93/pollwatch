-- Address-level mail blocks survive account deletion. Invitation-only withdrawals
-- are not bounces: they must not prevent a requested password reset.
ALTER TABLE public.notification_mail_suppressions
  DROP CONSTRAINT notification_mail_suppressions_reason_check,
  ADD CONSTRAINT notification_mail_suppressions_reason_check CHECK (reason IN ('bounced', 'complained', 'legacy'));
CREATE TABLE public.notification_invite_stops (
  recipient text PRIMARY KEY CHECK (recipient = lower(btrim(recipient)) AND recipient <> ''),
  stopped_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notification_invite_stops ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_invite_stops FROM PUBLIC;
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.notification_invite_stops FROM %I', target);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
INSERT INTO public.notification_mail_suppressions (recipient, reason, suppressed_at)
  SELECT lower(btrim(email)), 'legacy', email_suppressed_at FROM public.volunteers
  WHERE email_suppressed_at IS NOT NULL AND btrim(email) <> ''
  ON CONFLICT (recipient) DO NOTHING;
INSERT INTO public.notification_invite_stops (recipient)
  SELECT lower(btrim(email)) FROM public.volunteers
  WHERE coalesce(answers->>'crewEmailInviteOptedOutAt', '') <> '' AND btrim(email) <> ''
  ON CONFLICT (recipient) DO NOTHING;
--> statement-breakpoint
-- Preserve legacy row flags even for deletions outside scheduled retention.
CREATE FUNCTION public.keep_mail_blocks() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE address text := lower(btrim(OLD.email));
BEGIN
  IF address <> '' AND OLD.email_suppressed_at IS NOT NULL THEN
    INSERT INTO public.notification_mail_suppressions (recipient, reason, suppressed_at)
    VALUES (address, 'legacy', OLD.email_suppressed_at) ON CONFLICT (recipient) DO NOTHING;
  END IF;
  IF address <> '' AND coalesce(OLD.answers->>'crewEmailInviteOptedOutAt', '') <> '' THEN
    INSERT INTO public.notification_invite_stops (recipient) VALUES (address) ON CONFLICT (recipient) DO NOTHING;
  END IF;
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.keep_mail_blocks() FROM PUBLIC;
CREATE TRIGGER keep_mail_blocks BEFORE DELETE ON public.volunteers
FOR EACH ROW EXECUTE FUNCTION public.keep_mail_blocks();
CREATE INDEX auth_interest_expiry_idx ON public.auth_attempts (created_at) WHERE kind = 'interest';
