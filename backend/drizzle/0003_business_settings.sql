CREATE TABLE "opportunity_rules" (
	"kind" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"most_at_once" smallint NOT NULL,
	"raise_again_after_days" smallint NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_rules_most" CHECK ("opportunity_rules"."most_at_once" between 1 and 50),
	CONSTRAINT "opportunity_rules_again" CHECK ("opportunity_rules"."raise_again_after_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"interval" "billing_interval" DEFAULT 'MONTH' NOT NULL,
	"trial_days" smallint NOT NULL,
	"courts_limit" integer NOT NULL,
	"for_sign_ups" boolean DEFAULT false NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_name_unique" UNIQUE("name"),
	CONSTRAINT "plans_price" CHECK ("plans"."price" >= 0),
	CONSTRAINT "plans_currency_format" CHECK ("plans"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "plans_trial_days" CHECK ("plans"."trial_days" between 0 and 365),
	CONSTRAINT "plans_courts_limit" CHECK ("plans"."courts_limit" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "plans_one_for_sign_ups" ON "plans" USING btree ("for_sign_ups") WHERE for_sign_ups;--> statement-breakpoint
-- Written by hand. The values of the product demo, so that the application works.
-- They are placeholders, not business decisions: "approved" stays false until
-- somebody decides. Changing them later is an UPDATE, not a new migration.
INSERT INTO "plans" ("name", "price", "currency", "interval", "trial_days", "courts_limit", "for_sign_ups", "approved")
  VALUES ('Starter', 79, 'USD', 'MONTH', 14, 4, true, false);
--> statement-breakpoint
INSERT INTO "opportunity_rules" ("kind", "enabled", "approved", "most_at_once", "raise_again_after_days", "settings") VALUES
  ('quietCourt', true, false, 3, 28, '{"weeks": 4, "belowPercent": 10, "periods": {"morning": {"from": "08:00", "to": "12:00"}, "afternoon": {"from": "13:00", "to": "17:00"}}, "discountPercent": 15, "expectedGainPercent": 20}'),
  ('fullEvenings', true, false, 3, 28, '{"hours": {"from": "18:00", "to": "23:00"}, "weekdaysInARow": 6, "weekendsInARow": 5, "priceIncreasePercent": 10}'),
  ('unpaidBalance', true, false, 3, 28, '{}'),
  ('lateCancellation', true, false, 3, 28, '{"lastBookings": 5, "cancelledLate": 2, "daysAhead": 7}'),
  ('lapsedRegular', true, false, 3, 28, '{"absentDays": 21, "goneAfterDays": 60, "bookings": 4, "withinWeeks": 8}');
