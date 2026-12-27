-- Server-only integration state. No changes to public-facing tables' shapes.
CREATE TABLE public.integration_api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issued_by uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  label text NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  scopes text[] NOT NULL CHECK (
    cardinality(scopes) BETWEEN 1 AND 3 AND array_position(scopes, NULL) IS NULL
    AND scopes <@ ARRAY['elections:read', 'sites:read', 'coverage:read']::text[]
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  revoked_at timestamptz
);
--> statement-breakpoint
CREATE INDEX integration_key_issuer_idx ON public.integration_api_keys (issued_by);
--> statement-breakpoint
-- Nothing is captured until the authenticated worker enables a time-limited lease.
-- Store a digest of the receiver URL, never the URL or signing secret.
CREATE TABLE public.integration_webhook_capture (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  destination text NOT NULL CHECK (destination ~ '^[a-f0-9]{64}$'),
  enabled_until timestamptz NOT NULL
);
--> statement-breakpoint
CREATE TABLE public.integration_webhook_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('assignment.changed', 'election.changed')),
  destination text NOT NULL CHECK (destination ~ '^[a-f0-9]{64}$'),
  occurred_at timestamptz NOT NULL,
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 6),
  claim_id uuid,
  lease_until timestamptz,
  delivered_at timestamptz,
  discarded_at timestamptz,
  CHECK ((claim_id IS NULL) = (lease_until IS NULL)),
  CHECK (delivered_at IS NULL OR discarded_at IS NULL)
);
--> statement-breakpoint
CREATE INDEX integration_outbox_due_idx ON public.integration_webhook_outbox (destination, available_at, id)
  WHERE delivered_at IS NULL AND discarded_at IS NULL AND attempts < 6;
--> statement-breakpoint
CREATE INDEX integration_outbox_retention_idx ON public.integration_webhook_outbox (occurred_at, id);
--> statement-breakpoint
ALTER TABLE public.integration_api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_webhook_capture ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_webhook_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.integration_api_keys, public.integration_webhook_capture, public.integration_webhook_outbox FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.integration_revoke_owner_keys() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD.role = 'owner' AND (NEW.role <> 'owner' OR NOT NEW.is_active) THEN
    UPDATE public.integration_api_keys SET revoked_at = now()
    WHERE issued_by = OLD.id AND revoked_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER integration_revoke_owner_keys AFTER UPDATE OF role, is_active ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.integration_revoke_owner_keys();
--> statement-breakpoint
CREATE FUNCTION public.integration_queue_event(event_kind text) RETURNS void
LANGUAGE sql SET search_path = pg_catalog, public AS $$
  INSERT INTO public.integration_webhook_outbox (kind, destination, occurred_at)
  SELECT event_kind, destination, date_trunc('minute', statement_timestamp())
  FROM public.integration_webhook_capture WHERE singleton AND enabled_until > statement_timestamp();
$$;
--> statement-breakpoint
CREATE FUNCTION public.integration_assignment_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.integration_webhook_capture WHERE singleton AND enabled_until > statement_timestamp()) THEN
    RETURN NULL;
  END IF;

  -- A statement creates at most one generic invalidation, not a per-volunteer log.
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM new_assignments a JOIN public.shifts s ON s.id = a.shift_id
               JOIN public.elections e ON e.id = s.election_id AND e.is_active
               WHERE a.attendance <> 'no_show') THEN
      PERFORM public.integration_queue_event('assignment.changed');
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF EXISTS (
      SELECT 1 FROM new_assignments a JOIN old_assignments o ON o.id = a.id
      WHERE (a.shift_id, a.slot, a.attendance = 'no_show') IS DISTINCT FROM (o.shift_id, o.slot, o.attendance = 'no_show')
        AND EXISTS (SELECT 1 FROM public.shifts s JOIN public.elections e ON e.id = s.election_id AND e.is_active
                    WHERE (s.id = a.shift_id AND a.attendance <> 'no_show') OR (s.id = o.shift_id AND o.attendance <> 'no_show'))
    ) THEN
      PERFORM public.integration_queue_event('assignment.changed');
    END IF;
  ELSIF pg_trigger_depth() = 1 THEN
    -- Do not record cascade deletes or privacy erasures. Only a direct release
    -- with its volunteer, shift and active election still present can invalidate.
    IF EXISTS (SELECT 1 FROM old_assignments a JOIN public.volunteers v ON v.id = a.volunteer_id
               JOIN public.shifts s ON s.id = a.shift_id
               JOIN public.elections e ON e.id = s.election_id AND e.is_active
               WHERE a.attendance <> 'no_show') THEN
      PERFORM public.integration_queue_event('assignment.changed');
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER integration_assignment_insert AFTER INSERT ON public.shift_assignments
  REFERENCING NEW TABLE AS new_assignments FOR EACH STATEMENT EXECUTE FUNCTION public.integration_assignment_event();
--> statement-breakpoint
CREATE TRIGGER integration_assignment_update AFTER UPDATE ON public.shift_assignments
  REFERENCING OLD TABLE AS old_assignments NEW TABLE AS new_assignments FOR EACH STATEMENT EXECUTE FUNCTION public.integration_assignment_event();
--> statement-breakpoint
CREATE TRIGGER integration_assignment_delete AFTER DELETE ON public.shift_assignments
  REFERENCING OLD TABLE AS old_assignments FOR EACH STATEMENT EXECUTE FUNCTION public.integration_assignment_event();
--> statement-breakpoint
CREATE FUNCTION public.integration_election_event() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.integration_webhook_capture WHERE singleton AND enabled_until > statement_timestamp()) THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM new_elections WHERE is_active) THEN
      PERFORM public.integration_queue_event('election.changed');
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF EXISTS (
      SELECT 1 FROM new_elections e JOIN old_elections o ON o.id = e.id
      WHERE (e.is_active OR o.is_active)
        AND (e.is_active, e.slug, e.name, e.kind, e.election_date, e.early_voting_start, e.early_voting_end, e.shift_signups_open)
            IS DISTINCT FROM
            (o.is_active, o.slug, o.name, o.kind, o.election_date, o.early_voting_start, o.early_voting_end, o.shift_signups_open)
    ) THEN
      PERFORM public.integration_queue_event('election.changed');
    END IF;
  ELSE
    IF EXISTS (SELECT 1 FROM old_elections WHERE is_active) THEN
      PERFORM public.integration_queue_event('election.changed');
    END IF;
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER integration_election_insert AFTER INSERT ON public.elections
  REFERENCING NEW TABLE AS new_elections FOR EACH STATEMENT EXECUTE FUNCTION public.integration_election_event();
--> statement-breakpoint
CREATE TRIGGER integration_election_update AFTER UPDATE ON public.elections
  REFERENCING OLD TABLE AS old_elections NEW TABLE AS new_elections FOR EACH STATEMENT EXECUTE FUNCTION public.integration_election_event();
--> statement-breakpoint
CREATE TRIGGER integration_election_delete AFTER DELETE ON public.elections
  REFERENCING OLD TABLE AS old_elections FOR EACH STATEMENT EXECUTE FUNCTION public.integration_election_event();
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.integration_revoke_owner_keys(), public.integration_queue_event(text),
  public.integration_assignment_event(), public.integration_election_event() FROM PUBLIC;
--> statement-breakpoint
DO $$
DECLARE target text;
BEGIN
  FOREACH target IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = target) THEN
      EXECUTE format('REVOKE ALL ON TABLE public.integration_api_keys, public.integration_webhook_capture, public.integration_webhook_outbox FROM %I', target);
      EXECUTE format('REVOKE ALL ON FUNCTION public.integration_revoke_owner_keys(), public.integration_queue_event(text), public.integration_assignment_event(), public.integration_election_event() FROM %I', target);
    END IF;
  END LOOP;
END $$;
