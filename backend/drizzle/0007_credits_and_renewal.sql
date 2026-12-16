ALTER TYPE "public"."adjustment_kind" ADD VALUE 'CREDITED';
--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'CREDIT';
--> statement-breakpoint
CREATE TABLE "credit_uses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"credit_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_uses_once" UNIQUE("credit_id","payment_id"),
	CONSTRAINT "credit_uses_amount" CHECK ("credit_uses"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "customer_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"adjustment_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"used" numeric(12, 2) DEFAULT 0 NOT NULL,
	"remaining" numeric(12, 2) GENERATED ALWAYS AS (amount - used) STORED NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" text NOT NULL,
	CONSTRAINT "customer_credits_adjustment_id_unique" UNIQUE("adjustment_id"),
	CONSTRAINT "customer_credits_customer_key" UNIQUE("facility_id","customer_id","id"),
	CONSTRAINT "customer_credits_amounts" CHECK ("customer_credits"."amount" > 0 and "customer_credits"."used" between 0 and "customer_credits"."amount")
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_amounts";
--> statement-breakpoint
DROP INDEX "booking_adjustments_booking_idx";
--> statement-breakpoint
DROP INDEX "bookings_unpaid_idx";
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "amount_credited" numeric(12, 2) DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "cancel_charge" numeric(12, 2);
--> statement-breakpoint
-- A column the database works out, so nothing is lost: it comes back with the new rule.
ALTER TABLE "bookings" drop column "refund_due";
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "refund_due" numeric(12, 2) GENERATED ALWAYS AS (greatest(0, amount_paid - amount_refunded - amount_credited - coalesce(cancel_charge, price - discount_amount))) STORED NOT NULL;
--> statement-breakpoint
CREATE INDEX "bookings_refund_due_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE refund_due > 0;
--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_booking_key" UNIQUE("booking_id","id");
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_key" UNIQUE("facility_id","customer_id","id");
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_key" UNIQUE("facility_id","customer_id","id");
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "interval_count" smallint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "grace_days" smallint DEFAULT 7 NOT NULL;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "interval_count" smallint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "grace_days" smallint DEFAULT 7 NOT NULL;
--> statement-breakpoint
ALTER TABLE "credit_uses" ADD CONSTRAINT "credit_uses_credit_fk" FOREIGN KEY ("facility_id","customer_id","credit_id") REFERENCES "public"."customer_credits"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "credit_uses" ADD CONSTRAINT "credit_uses_payment_fk" FOREIGN KEY ("facility_id","customer_id","payment_id") REFERENCES "public"."payments"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_booking_fk" FOREIGN KEY ("facility_id","customer_id","booking_id") REFERENCES "public"."bookings"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_adjustment_fk" FOREIGN KEY ("booking_id","adjustment_id") REFERENCES "public"."booking_adjustments"("booking_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "credit_uses_payment_idx" ON "credit_uses" USING btree ("payment_id");
--> statement-breakpoint
CREATE INDEX "customer_credits_open_idx" ON "customer_credits" USING btree ("customer_id","at") WHERE used < amount;
--> statement-breakpoint
CREATE INDEX "bookings_unpaid_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE status <> 'CANCELLED' and amount_paid - amount_refunded - amount_credited < total;
--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_interval_count" CHECK ("plans"."interval_count" between 1 and 60);
--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_grace_days" CHECK ("plans"."grace_days" between 0 and 90);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_interval_count" CHECK ("subscriptions"."interval_count" between 1 and 60);
--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_grace_days" CHECK ("subscriptions"."grace_days" between 0 and 90);
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_money_back" CHECK ("bookings"."amount_refunded" >= 0 and "bookings"."amount_credited" >= 0 and "bookings"."amount_refunded" + "bookings"."amount_credited" <= "bookings"."amount_paid");
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_cancel_charge" CHECK ("bookings"."cancel_charge" is null or ("bookings"."status" = 'CANCELLED' and "bookings"."cancel_charge" >= 0));
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_amounts" CHECK ("bookings"."price" >= 0 and "bookings"."discount_amount" between 0 and "bookings"."price" and "bookings"."amount_paid" >= 0);
--> statement-breakpoint
-- Written by hand: what Drizzle cannot generate.
--
-- Using credit is adding a row to "credit_uses". This keeps "used" equal to
-- their sum, and the check on the table stops it from going above the amount.
CREATE FUNCTION "use_credit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "customer_credits" SET "used" = "used" + NEW."amount" WHERE "id" = NEW."credit_id";
  RETURN NULL;
END $$;
--> statement-breakpoint
-- Nothing else may change a credit, and nothing deletes one.
CREATE FUNCTION "protect_credit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR pg_trigger_depth() < 2 OR to_jsonb(OLD) - 'used' - 'remaining' <> to_jsonb(NEW) - 'used' - 'remaining' THEN
    RAISE EXCEPTION 'A credit changes only when it is used, through "credit_uses"' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER "credit_uses_counted" AFTER INSERT ON "credit_uses" FOR EACH ROW EXECUTE FUNCTION "use_credit"();
--> statement-breakpoint
CREATE TRIGGER "credit_uses_permanent" BEFORE UPDATE OR DELETE ON "credit_uses" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "customer_credits_protected" BEFORE UPDATE OR DELETE ON "customer_credits" FOR EACH ROW EXECUTE FUNCTION "protect_credit"();
--> statement-breakpoint
-- Paid plans did not end before this. One that is already past its renewal date
-- gets a week from now, so its owner hears about it before anything stops working.
SELECT set_config('sportvenue.actor', 'Migration 0007: time for a notice before paid plans can end', true);
--> statement-breakpoint
UPDATE "subscriptions" SET "renews_on" = current_date + 7 WHERE "status" IN ('ACTIVE', 'PAST_DUE') AND "renews_on" <= current_date;
--> statement-breakpoint
SELECT set_config('sportvenue.actor', '', true);
