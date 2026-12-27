CREATE TABLE "cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"election_id" uuid NOT NULL,
	"location_id" uuid,
	"volunteer_id" uuid NOT NULL,
	"shift_id" uuid,
	"slot" "slot_role" NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"cancelled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "volunteer_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"election_id" uuid NOT NULL,
	"volunteer_id" uuid NOT NULL,
	"availability" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"trained_at" timestamp with time zone,
	"approval" text DEFAULT 'pending' NOT NULL,
	"credential" text DEFAULT 'pending' NOT NULL,
	"invited_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "waitlist" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"volunteer_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "shift_assignments_slot_unique";--> statement-breakpoint
ALTER TABLE "locations" ALTER COLUMN "state" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "birthdate" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "street" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "city" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "state" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "state" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "postal_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ALTER COLUMN "cell_phone" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "latitude" double precision;--> statement-breakpoint
ALTER TABLE "locations" ADD COLUMN "longitude" double precision;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD COLUMN "attendance" text DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "shift_assignments" ADD COLUMN "attendance_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "primary_capacity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "backup_capacity" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "sms_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "sms_consent_text" text;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "consent_text" text;--> statement-breakpoint
ALTER TABLE "volunteers" ADD COLUMN "answers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_election_id_elections_id_fk" FOREIGN KEY ("election_id") REFERENCES "public"."elections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_volunteer_id_volunteers_id_fk" FOREIGN KEY ("volunteer_id") REFERENCES "public"."volunteers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "volunteer_cycles" ADD CONSTRAINT "volunteer_cycles_election_id_elections_id_fk" FOREIGN KEY ("election_id") REFERENCES "public"."elections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "volunteer_cycles" ADD CONSTRAINT "volunteer_cycles_volunteer_id_volunteers_id_fk" FOREIGN KEY ("volunteer_id") REFERENCES "public"."volunteers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist" ADD CONSTRAINT "waitlist_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist" ADD CONSTRAINT "waitlist_volunteer_id_volunteers_id_fk" FOREIGN KEY ("volunteer_id") REFERENCES "public"."volunteers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cancellations_election_idx" ON "cancellations" USING btree ("election_id","cancelled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "volunteer_cycles_unique" ON "volunteer_cycles" USING btree ("election_id","volunteer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_unique" ON "waitlist" USING btree ("shift_id","volunteer_id");--> statement-breakpoint
CREATE INDEX "waitlist_fifo" ON "waitlist" USING btree ("shift_id","created_at");--> statement-breakpoint
CREATE INDEX "shift_assignments_slot_idx" ON "shift_assignments" USING btree ("shift_id","slot");
--> statement-breakpoint
ALTER TABLE "cancellations" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."cancellations" FROM PUBLIC;
ALTER TABLE "volunteer_cycles" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."volunteer_cycles" FROM PUBLIC;
ALTER TABLE "waitlist" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public."waitlist" FROM PUBLIC;
DO $$
DECLARE target text;
BEGIN
 FOREACH target IN ARRAY ARRAY['anon','authenticated'] LOOP
   IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=target) THEN
     EXECUTE format('REVOKE ALL ON TABLE public.cancellations, public.volunteer_cycles, public.waitlist FROM %I',target);
   END IF;
 END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE public.shifts ADD CONSTRAINT seat_bounds CHECK (primary_capacity BETWEEN 1 AND 100 AND backup_capacity BETWEEN 0 AND 100);
ALTER TABLE public.locations ADD CONSTRAINT coordinate_pair CHECK ((latitude IS NULL AND longitude IS NULL) OR (latitude IS NOT NULL AND longitude IS NOT NULL AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180));
ALTER TABLE public.shift_assignments ADD CONSTRAINT valid_attendance CHECK (attendance IN ('pending','checked_in','no_show'));
ALTER TABLE public.volunteer_cycles ADD CONSTRAINT valid_cycle CHECK (approval IN ('pending','approved','declined') AND credential IN ('pending','issued','revoked') AND jsonb_typeof(availability)='array');
--> statement-breakpoint
-- Lock the slot first. Independent transactions can otherwise both see an empty last seat.
CREATE FUNCTION public.guard_shift_capacity() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE s public.shifts%ROWTYPE; seats integer;
BEGIN
 IF NEW.attendance='no_show' THEN RETURN NEW; END IF;
 SELECT * INTO STRICT s FROM public.shifts WHERE id=NEW.shift_id FOR UPDATE;
 seats := CASE WHEN NEW.slot='primary' THEN s.primary_capacity ELSE s.backup_capacity END;
 IF (SELECT count(*) FROM public.shift_assignments a WHERE a.shift_id=s.id AND a.slot=NEW.slot AND a.attendance<>'no_show' AND a.id<>NEW.id) >= seats THEN
   RAISE EXCEPTION 'Slot filled' USING ERRCODE='23505', CONSTRAINT='capacity_guard';
 END IF;
 IF EXISTS (SELECT 1 FROM public.volunteer_cycles c WHERE c.volunteer_id=NEW.volunteer_id AND c.election_id=s.election_id AND (c.approval='declined' OR c.credential='revoked')) THEN
   RAISE EXCEPTION 'Assignment not eligible' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_shift_capacity() FROM PUBLIC;
CREATE TRIGGER capacity_guard BEFORE INSERT OR UPDATE OF slot,shift_id,attendance,volunteer_id ON public.shift_assignments FOR EACH ROW EXECUTE FUNCTION public.guard_shift_capacity();
--> statement-breakpoint
CREATE FUNCTION public.guard_shift_resize() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM public.shift_assignments WHERE shift_id=NEW.id AND attendance<>'no_show' GROUP BY slot HAVING count(*)>CASE WHEN slot='primary' THEN NEW.primary_capacity ELSE NEW.backup_capacity END) THEN
   RAISE EXCEPTION 'Release occupied seats before reducing capacity' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_shift_resize() FROM PUBLIC;
CREATE TRIGGER resize_guard BEFORE UPDATE OF primary_capacity,backup_capacity ON public.shifts FOR EACH ROW EXECUTE FUNCTION public.guard_shift_resize();
--> statement-breakpoint
CREATE FUNCTION public.log_release() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO public.cancellations (election_id,location_id,volunteer_id,shift_id,slot,starts_at)
 SELECT s.election_id,s.location_id,OLD.volunteer_id,s.id,OLD.slot,s.starts_at
 FROM public.shifts s JOIN public.volunteers v ON v.id=OLD.volunteer_id WHERE s.id=OLD.shift_id;
 RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.log_release() FROM PUBLIC;
CREATE TRIGGER record_cancellation AFTER DELETE ON public.shift_assignments FOR EACH ROW EXECUTE FUNCTION public.log_release();
