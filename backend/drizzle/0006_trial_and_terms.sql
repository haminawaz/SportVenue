CREATE TABLE "billing_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"table_name" text NOT NULL,
	"record_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb
);
--> statement-breakpoint
CREATE TABLE "plan_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"plan_id" uuid,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "plan_requests" ADD CONSTRAINT "plan_requests_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_requests" ADD CONSTRAINT "plan_requests_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_changes_record_idx" ON "billing_changes" USING btree ("record_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_requests_one_open" ON "plan_requests" USING btree ("facility_id") WHERE handled_at is null;--> statement-breakpoint
CREATE INDEX "plan_requests_plan_idx" ON "plan_requests" USING btree ("plan_id");--> statement-breakpoint
-- Written by hand: what Drizzle cannot generate.
--
-- Writes every change to a plan or to a facility's terms into "billing_changes",
-- and refuses one that does not say who decided it. To change something by hand:
--   BEGIN; SET LOCAL sportvenue.actor = 'Your name'; UPDATE ...; COMMIT;
CREATE FUNCTION "record_billing_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  who text := nullif(btrim(current_setting('sportvenue.actor', true)), '');
  old_row jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  new_row jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  this_row jsonb := coalesce(new_row, old_row);
BEGIN
  IF TG_OP = 'UPDATE' AND old_row - 'updated_at' = new_row - 'updated_at' THEN
    RETURN NULL;
  END IF;
  IF who IS NULL THEN
    RAISE EXCEPTION 'Say who changes "%": SET LOCAL sportvenue.actor = ''name'' in the same transaction', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A facility gets terms only from a plan that somebody has approved.
  IF TG_TABLE_NAME = 'subscriptions' AND TG_OP <> 'DELETE' AND new_row->>'terms_fixed_at' IS NOT NULL
     AND (TG_OP = 'INSERT' OR old_row->>'plan_id' IS DISTINCT FROM new_row->>'plan_id' OR old_row->>'terms_fixed_at' IS NULL)
     AND EXISTS (SELECT FROM "plans" p WHERE p."id" = (new_row->>'plan_id')::uuid AND NOT p."approved") THEN
    RAISE EXCEPTION 'This plan is not approved' USING ERRCODE = 'check_violation', CONSTRAINT = 'subscriptions_plan_approved';
  END IF;
  INSERT INTO "billing_changes" ("actor", "table_name", "record_id", "before", "after")
    VALUES (who, TG_TABLE_NAME, coalesce(this_row->>'id', this_row->>'facility_id')::uuid, old_row, new_row);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE FUNCTION "refuse_change"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Rows in "%" are never changed or deleted', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
-- Where the record begins.
INSERT INTO "billing_changes" ("actor", "table_name", "record_id", "after") SELECT 'Before this record began', 'plans', "id", to_jsonb(p) FROM "plans" p;
--> statement-breakpoint
INSERT INTO "billing_changes" ("actor", "table_name", "record_id", "after") SELECT 'Before this record began', 'subscriptions', "facility_id", to_jsonb(s) FROM "subscriptions" s;
--> statement-breakpoint
CREATE TRIGGER "plans_recorded" AFTER INSERT OR UPDATE OR DELETE ON "plans" FOR EACH ROW EXECUTE FUNCTION "record_billing_change"();
--> statement-breakpoint
CREATE TRIGGER "subscriptions_recorded" AFTER INSERT OR UPDATE OR DELETE ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION "record_billing_change"();
--> statement-breakpoint
CREATE TRIGGER "billing_changes_permanent" BEFORE UPDATE OR DELETE ON "billing_changes" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
-- The same promise for a booking's money: what was received and what was given back stays written down.
CREATE TRIGGER "payments_permanent" BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "booking_adjustments_permanent" BEFORE UPDATE OR DELETE ON "booking_adjustments" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
