CREATE TYPE "public"."billing_interval" AS ENUM('MONTH', 'YEAR');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('PAID', 'OPEN', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."booking_event_type" AS ENUM('CREATED', 'UPDATED', 'RESCHEDULED', 'CANCELLED', 'PAYMENT', 'REMINDER', 'STATUS');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('CONFIRMED', 'PENDING', 'COMPLETED', 'CANCELLED', 'NO_SHOW');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('CASH', 'CARD', 'BANK_TRANSFER', 'WALLET');--> statement-breakpoint
CREATE TYPE "public"."court_status" AS ENUM('ACTIVE', 'MAINTENANCE', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."customer_status" AS ENUM('ACTIVE', 'INACTIVE');--> statement-breakpoint
CREATE TYPE "public"."help_message_kind" AS ENUM('question', 'dates', 'ask-dates', 'answer');--> statement-breakpoint
CREATE TYPE "public"."notification_link_kind" AS ENUM('booking', 'customer', 'payment', 'court', 'opportunity');--> statement-breakpoint
CREATE TYPE "public"."notification_type" AS ENUM('BOOKING_REMINDER', 'BOOKING_CREATED', 'BOOKING_CANCELLED', 'PAYMENT_REMINDER', 'PAYMENT_RECEIVED', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."opportunity_status" AS ENUM('OPEN', 'IN_PROGRESS', 'RESOLVED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."opportunity_type" AS ENUM('LOW_UTILIZATION', 'OUTSTANDING_PAYMENT', 'CANCELLATION_RISK', 'REPEAT_CUSTOMER', 'PRICE_OPPORTUNITY', 'FULLY_BOOKED_PERIOD');--> statement-breakpoint
CREATE TYPE "public"."lead_intent" AS ENUM('demo', 'quote');--> statement-breakpoint
CREATE TYPE "public"."discount_kind" AS ENUM('PERCENT', 'AMOUNT');--> statement-breakpoint
CREATE TYPE "public"."pricing_subject" AS ENUM('COURT_RATE', 'RULE', 'DISCOUNT');--> statement-breakpoint
ALTER TYPE "public"."user_status" ADD VALUE 'PENDING' BEFORE 'ACTIVE';--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"issued_on" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"status" "invoice_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"facility_id" uuid PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"status" "subscription_status" NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"interval" "billing_interval" DEFAULT 'MONTH' NOT NULL,
	"renews_on" date NOT NULL,
	"courts_limit" integer NOT NULL,
	"card_brand" text,
	"card_last4" text,
	"card_expires" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_courts_limit" CHECK ("subscriptions"."courts_limit" > 0),
	CONSTRAINT "subscriptions_card" CHECK (num_nonnulls("subscriptions"."card_brand", "subscriptions"."card_last4", "subscriptions"."card_expires") in (0, 3) and ("subscriptions"."card_last4" is null or "subscriptions"."card_last4" ~ '^[0-9]{4}$'))
);
--> statement-breakpoint
CREATE TABLE "booking_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"type" "booking_event_type" NOT NULL,
	"description" text NOT NULL,
	"actor" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"reference" text NOT NULL,
	"court_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"start_at" timestamp(0) NOT NULL,
	"end_at" timestamp(0) NOT NULL,
	"status" "booking_status" NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"discount_amount" numeric(12, 2) DEFAULT 0 NOT NULL,
	"discount_id" uuid,
	"discount_name" text,
	"total" numeric(12, 2) GENERATED ALWAYS AS (price - discount_amount) STORED NOT NULL,
	"amount_paid" numeric(12, 2) DEFAULT 0 NOT NULL,
	"refunded" boolean DEFAULT false NOT NULL,
	"notes" text,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_facility_id_id_key" UNIQUE("facility_id","id"),
	CONSTRAINT "bookings_reference_key" UNIQUE("facility_id","reference"),
	CONSTRAINT "bookings_order" CHECK ("bookings"."end_at" > "bookings"."start_at" and "bookings"."end_at"::date = "bookings"."start_at"::date),
	CONSTRAINT "bookings_amounts" CHECK ("bookings"."price" >= 0 and "bookings"."discount_amount" between 0 and "bookings"."price" and "bookings"."amount_paid" >= 0)
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"booking_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"method" "payment_method" NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"recorded_by" text NOT NULL,
	CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "courts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sport" text NOT NULL,
	"surface" text,
	"indoor" boolean NOT NULL,
	"status" "court_status" DEFAULT 'ACTIVE' NOT NULL,
	"hourly_rate" numeric(12, 2) NOT NULL,
	"slot_minutes" smallint NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "courts_facility_id_id_key" UNIQUE("facility_id","id"),
	CONSTRAINT "courts_rate_positive" CHECK ("courts"."hourly_rate" > 0),
	CONSTRAINT "courts_slot_minutes" CHECK ("courts"."slot_minutes" in (30, 60, 90))
);
--> statement-breakpoint
CREATE TABLE "customer_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"phone_digits" text GENERATED ALWAYS AS (regexp_replace(phone, '[^0-9]', '', 'g')) STORED NOT NULL,
	"email" text,
	"status" "customer_status" DEFAULT 'ACTIVE' NOT NULL,
	"is_regular" boolean DEFAULT false NOT NULL,
	"regular_court_id" uuid,
	"regular_weekday" smallint,
	"regular_start_time" time,
	"regular_duration_minutes" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_facility_id_id_key" UNIQUE("facility_id","id"),
	CONSTRAINT "customers_phone_key" UNIQUE("facility_id","phone_digits"),
	CONSTRAINT "customers_regular_slot" CHECK (num_nonnulls("customers"."regular_court_id", "customers"."regular_weekday", "customers"."regular_start_time", "customers"."regular_duration_minutes") in (0, 4)),
	CONSTRAINT "customers_regular_weekday" CHECK ("customers"."regular_weekday" between 0 and 6)
);
--> statement-breakpoint
CREATE TABLE "facility_hours" (
	"facility_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"opens" time NOT NULL,
	"closes" time NOT NULL,
	CONSTRAINT "facility_hours_facility_id_weekday_pk" PRIMARY KEY("facility_id","weekday"),
	CONSTRAINT "facility_hours_weekday" CHECK ("facility_hours"."weekday" between 0 and 6),
	CONSTRAINT "facility_hours_order" CHECK ("facility_hours"."closed" or "facility_hours"."closes" > "facility_hours"."opens")
);
--> statement-breakpoint
CREATE TABLE "help_chats" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "help_messages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "help_messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"chat_id" uuid NOT NULL,
	"kind" "help_message_kind" NOT NULL,
	"topic" text,
	"start_date" date,
	"end_date" date,
	"label" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"push" boolean DEFAULT true NOT NULL,
	"email" boolean DEFAULT true NOT NULL,
	"booking_reminders" boolean DEFAULT true NOT NULL,
	"reminder_lead_minutes" smallint DEFAULT 60 NOT NULL,
	"new_bookings" boolean DEFAULT true NOT NULL,
	"cancellations" boolean DEFAULT true NOT NULL,
	"payment_reminders" boolean DEFAULT true NOT NULL,
	"payments_received" boolean DEFAULT false NOT NULL,
	"daily_summary" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_lead" CHECK ("notification_preferences"."reminder_lead_minutes" in (30, 60, 120, 1440))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"type" "notification_type" NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"read" boolean DEFAULT false NOT NULL,
	"link_kind" "notification_link_kind",
	"link_id" uuid,
	"once_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_link" CHECK (num_nonnulls("notifications"."link_kind", "notifications"."link_id") in (0, 2))
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"type" "opportunity_type" NOT NULL,
	"status" "opportunity_status" DEFAULT 'OPEN' NOT NULL,
	"subject" text NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"court_id" uuid,
	"booking_id" uuid,
	"customer_id" uuid,
	"start_at" timestamp(0),
	"end_at" timestamp(0),
	"recommended_action" jsonb NOT NULL,
	"potential_revenue" numeric(12, 2),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"closed_note" text,
	CONSTRAINT "opportunities_closed" CHECK (("opportunities"."status" in ('RESOLVED', 'DISMISSED')) = ("opportunities"."closed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "leads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"intent" "lead_intent" NOT NULL,
	"name" text NOT NULL,
	"facility_name" text NOT NULL,
	"city" text NOT NULL,
	"phone" text NOT NULL,
	"email" text NOT NULL,
	"courts" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "discounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"name" text NOT NULL,
	"code" text,
	"kind" "discount_kind" NOT NULL,
	"value" numeric(12, 2) NOT NULL,
	"court_ids" uuid[] DEFAULT '{}' NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"weekdays" smallint[] DEFAULT '{}' NOT NULL,
	"start_time" time,
	"end_time" time,
	"max_uses" integer,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"active" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discounts_facility_id_id_key" UNIQUE("facility_id","id"),
	CONSTRAINT "discounts_value" CHECK ("discounts"."value" > 0 and ("discounts"."kind" = 'AMOUNT' or "discounts"."value" <= 100)),
	CONSTRAINT "discounts_dates" CHECK ("discounts"."valid_to" >= "discounts"."valid_from"),
	CONSTRAINT "discounts_times" CHECK (num_nonnulls("discounts"."start_time", "discounts"."end_time") in (0, 2) and ("discounts"."start_time" is null or "discounts"."end_time" > "discounts"."start_time")),
	CONSTRAINT "discounts_max_uses" CHECK ("discounts"."max_uses" >= 1),
	CONSTRAINT "discounts_weekdays" CHECK ("discounts"."weekdays" <@ '{0,1,2,3,4,5,6}'::smallint[])
);
--> statement-breakpoint
CREATE TABLE "pricing_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"subject" "pricing_subject" NOT NULL,
	"subject_name" text NOT NULL,
	"change" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pricing_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"name" text NOT NULL,
	"court_id" uuid,
	"weekdays" smallint[] NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"hourly_rate" numeric(12, 2) NOT NULL,
	"active" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pricing_rules_order" CHECK ("pricing_rules"."end_time" > "pricing_rules"."start_time"),
	CONSTRAINT "pricing_rules_rate_positive" CHECK ("pricing_rules"."hourly_rate" > 0),
	CONSTRAINT "pricing_rules_weekdays" CHECK (cardinality("pricing_rules"."weekdays") > 0 and "pricing_rules"."weekdays" <@ '{0,1,2,3,4,5,6}'::smallint[])
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "password_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "sports" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "city" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "postal_code" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "country" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "phone" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "website" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "default_slot_minutes" smallint DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "buffer_minutes" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "cancellation_window_hours" smallint DEFAULT 12 NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "booking_lead_days" smallint DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "next_booking_number" integer DEFAULT 1001 NOT NULL;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "daily_jobs_ran_on" date;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "signup_courts" text;--> statement-breakpoint
ALTER TABLE "facilities" ADD COLUMN "signup_note" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_email" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_court_fk" FOREIGN KEY ("facility_id","court_id") REFERENCES "public"."courts"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_fk" FOREIGN KEY ("facility_id","customer_id") REFERENCES "public"."customers"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_discount_fk" FOREIGN KEY ("facility_id","discount_id") REFERENCES "public"."discounts"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_fk" FOREIGN KEY ("facility_id","booking_id") REFERENCES "public"."bookings"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_fk" FOREIGN KEY ("facility_id","customer_id") REFERENCES "public"."customers"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courts" ADD CONSTRAINT "courts_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_notes" ADD CONSTRAINT "customer_notes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_regular_court_fk" FOREIGN KEY ("facility_id","regular_court_id") REFERENCES "public"."courts"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facility_hours" ADD CONSTRAINT "facility_hours_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_chats" ADD CONSTRAINT "help_chats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "help_messages" ADD CONSTRAINT "help_messages_chat_id_help_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "public"."help_chats"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_court_fk" FOREIGN KEY ("facility_id","court_id") REFERENCES "public"."courts"("facility_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_booking_fk" FOREIGN KEY ("facility_id","booking_id") REFERENCES "public"."bookings"("facility_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_customer_fk" FOREIGN KEY ("facility_id","customer_id") REFERENCES "public"."customers"("facility_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_history" ADD CONSTRAINT "pricing_history_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pricing_rules" ADD CONSTRAINT "pricing_rules_court_fk" FOREIGN KEY ("facility_id","court_id") REFERENCES "public"."courts"("facility_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "invoices_facility_idx" ON "invoices" USING btree ("facility_id","issued_on");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bookings_facility_start_idx" ON "bookings" USING btree ("facility_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_customer_idx" ON "bookings" USING btree ("customer_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_discount_idx" ON "bookings" USING btree ("discount_id");--> statement-breakpoint
CREATE INDEX "bookings_unpaid_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE status <> 'CANCELLED' and amount_paid < total;--> statement-breakpoint
CREATE INDEX "bookings_start_idx" ON "bookings" USING btree ("start_at");--> statement-breakpoint
CREATE INDEX "payments_facility_received_idx" ON "payments" USING btree ("facility_id","received_at");--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "payments_customer_idx" ON "payments" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "courts_name_key" ON "courts" USING btree ("facility_id",lower("name"));--> statement-breakpoint
CREATE INDEX "customer_notes_customer_idx" ON "customer_notes" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "customers_regular_court_idx" ON "customers" USING btree ("regular_court_id");--> statement-breakpoint
CREATE INDEX "help_chats_user_idx" ON "help_chats" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "help_messages_chat_idx" ON "help_messages" USING btree ("chat_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_once_key" ON "notifications" USING btree ("facility_id","once_key");--> statement-breakpoint
CREATE INDEX "notifications_facility_idx" ON "notifications" USING btree ("facility_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_unread_idx" ON "notifications" USING btree ("facility_id") WHERE not read;--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_open_subject_key" ON "opportunities" USING btree ("facility_id","type","subject") WHERE status in ('OPEN', 'IN_PROGRESS');--> statement-breakpoint
CREATE INDEX "opportunities_facility_idx" ON "opportunities" USING btree ("facility_id","created_at");--> statement-breakpoint
CREATE INDEX "opportunities_court_idx" ON "opportunities" USING btree ("court_id");--> statement-breakpoint
CREATE INDEX "opportunities_booking_idx" ON "opportunities" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "opportunities_customer_idx" ON "opportunities" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "discounts_code_key" ON "discounts" USING btree ("facility_id","code");--> statement-breakpoint
CREATE INDEX "pricing_history_facility_idx" ON "pricing_history" USING btree ("facility_id","at");--> statement-breakpoint
CREATE INDEX "pricing_rules_facility_idx" ON "pricing_rules" USING btree ("facility_id","court_id");--> statement-breakpoint
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_slot_minutes" CHECK ("facilities"."default_slot_minutes" in (30, 60, 90));--> statement-breakpoint
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_cancellation_window" CHECK ("facilities"."cancellation_window_hours" between 0 and 168);--> statement-breakpoint
ALTER TABLE "facilities" ADD CONSTRAINT "facilities_lead_days" CHECK ("facilities"."booking_lead_days" between 1 and 365);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_pending_email_lowercase" CHECK ("users"."pending_email" = lower("users"."pending_email"));