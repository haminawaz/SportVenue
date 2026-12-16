CREATE TYPE "public"."adjustment_kind" AS ENUM('REFUND_DUE', 'USED', 'REFUNDED');--> statement-breakpoint
ALTER TYPE "public"."booking_event_type" ADD VALUE 'REFUND';--> statement-breakpoint
CREATE TABLE "booking_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" "adjustment_kind" NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"method" "payment_method",
	"description" text NOT NULL,
	"note" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" text NOT NULL,
	CONSTRAINT "booking_adjustments_amount" CHECK ("booking_adjustments"."amount" > 0),
	CONSTRAINT "booking_adjustments_method" CHECK ("booking_adjustments"."method" is null or "booking_adjustments"."kind" = 'REFUNDED')
);
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "bookings_amounts";--> statement-breakpoint
DROP INDEX "bookings_unpaid_idx";--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "amount_refunded" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "refund_due" numeric(12, 2) GENERATED ALWAYS AS (greatest(0, amount_paid - amount_refunded - (price - discount_amount))) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_booking_fk" FOREIGN KEY ("facility_id","booking_id") REFERENCES "public"."bookings"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_adjustments_booking_idx" ON "booking_adjustments" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bookings_refund_due_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE refund_due > 0;--> statement-breakpoint
CREATE INDEX "bookings_unpaid_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE status <> 'CANCELLED' and amount_paid - amount_refunded < total;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_amounts" CHECK ("bookings"."price" >= 0 and "bookings"."discount_amount" between 0 and "bookings"."price" and "bookings"."amount_paid" >= 0 and "bookings"."amount_refunded" between 0 and "bookings"."amount_paid");--> statement-breakpoint
-- Written by hand. Bookings cancelled with "payment marked as refunded" before this: everything paid was given back.
UPDATE "bookings" SET "amount_refunded" = "amount_paid" WHERE "refunded" AND "amount_paid" > 0;
--> statement-breakpoint
INSERT INTO "booking_adjustments" ("facility_id", "booking_id", "kind", "amount", "description", "at", "recorded_by")
  SELECT b."facility_id", b."id", k."kind", b."amount_paid", 'Booking cancelled', coalesce(b."cancelled_at", b."updated_at"),
    coalesce((SELECT e."actor" FROM "booking_events" e WHERE e."booking_id" = b."id" AND e."type" = 'CANCELLED' ORDER BY e."at" DESC LIMIT 1), 'SportVenue')
  FROM "bookings" b CROSS JOIN (VALUES ('REFUND_DUE'::"adjustment_kind"), ('REFUNDED'::"adjustment_kind")) k("kind")
  WHERE b."refunded" AND b."amount_paid" > 0;
--> statement-breakpoint
-- Bookings moved to a cheaper slot before this: they only showed as "paid".
INSERT INTO "booking_adjustments" ("facility_id", "booking_id", "kind", "amount", "description", "at", "recorded_by")
  SELECT b."facility_id", b."id", 'REFUND_DUE', b."refund_due", 'Moved to a cheaper slot', coalesce(e."at", b."updated_at"), coalesce(e."actor", 'SportVenue')
  FROM "bookings" b LEFT JOIN LATERAL (SELECT "at", "actor" FROM "booking_events" WHERE "booking_id" = b."id" AND "type" = 'RESCHEDULED' ORDER BY "at" DESC LIMIT 1) e ON true
  WHERE b."refund_due" > 0;
