CREATE TABLE public.notification_mail_deliveries (
  source text NOT NULL,
  message_id text NOT NULL,
  recipient text NOT NULL,
  status text NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'deferred', 'delivered', 'bounced', 'complained')),
  accepted_at timestamptz NOT NULL DEFAULT now(),
  status_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, message_id, recipient)
);
CREATE INDEX notification_mail_deliveries_recipient_idx ON public.notification_mail_deliveries (recipient);
CREATE INDEX notification_mail_deliveries_accepted_idx ON public.notification_mail_deliveries (accepted_at);
CREATE TABLE public.notification_mail_suppressions (
  recipient text PRIMARY KEY,
  reason text NOT NULL CHECK (reason IN ('bounced', 'complained')),
  suppressed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.notification_sms_stops (
  sender text NOT NULL,
  phone text NOT NULL,
  stopped_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sender, phone)
);
CREATE INDEX notification_sms_stops_phone_idx ON public.notification_sms_stops (phone);
CREATE TABLE public.notification_callback_events (
  channel text NOT NULL CHECK (channel IN ('mail', 'sms')),
  source text NOT NULL,
  event_id text NOT NULL,
  subject_key text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (channel, source, event_id)
);
CREATE INDEX notification_callback_events_subject_idx ON public.notification_callback_events (channel, subject_key);
CREATE INDEX notification_callback_events_received_idx ON public.notification_callback_events (received_at);
--> statement-breakpoint
ALTER TABLE public.notification_mail_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_mail_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_sms_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_callback_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.notification_mail_deliveries, public.notification_mail_suppressions, public.notification_sms_stops, public.notification_callback_events FROM PUBLIC;
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = target) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.notification_mail_deliveries, public.notification_mail_suppressions, public.notification_sms_stops, public.notification_callback_events FROM %I', target);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE INDEX volunteers_suppressed_mail_idx ON public.volunteers (lower(email)) WHERE email_suppressed_at IS NOT NULL;
ALTER TABLE public.volunteers ADD COLUMN sms_consent_phone text;
-- Do not infer consent for existing rows. A changed number must not inherit old consent.
CREATE FUNCTION public.bind_sms_consent_phone() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.cell_phone IS DISTINCT FROM OLD.cell_phone AND NEW.sms_consent_at IS NOT DISTINCT FROM OLD.sms_consent_at THEN
      NEW.sms_consent_at := NULL;
      NEW.sms_consent_text := NULL;
    END IF;
    IF NEW.cell_phone IS NOT DISTINCT FROM OLD.cell_phone AND NEW.sms_consent_at IS NOT DISTINCT FROM OLD.sms_consent_at
       AND NEW.sms_consent_text IS NOT DISTINCT FROM OLD.sms_consent_text THEN
      NEW.sms_consent_phone := OLD.sms_consent_phone;
      RETURN NEW;
    END IF;
  END IF;
  NEW.sms_consent_phone := CASE WHEN NEW.sms_consent_at IS NOT NULL AND length(btrim(NEW.sms_consent_text)) > 0
                                THEN NEW.cell_phone ELSE NULL END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bind_sms_consent_phone() FROM PUBLIC;
CREATE TRIGGER bind_sms_consent_phone BEFORE INSERT OR UPDATE OF cell_phone, sms_consent_at, sms_consent_text, sms_consent_phone
ON public.volunteers FOR EACH ROW EXECUTE FUNCTION public.bind_sms_consent_phone();
