CREATE TYPE "public"."billing_interval" AS ENUM('MONTH', 'YEAR');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('PAID', 'OPEN', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."adjustment_kind" AS ENUM('REFUND_DUE', 'USED', 'REFUNDED', 'CREDITED');--> statement-breakpoint
CREATE TYPE "public"."booking_event_type" AS ENUM('CREATED', 'UPDATED', 'RESCHEDULED', 'CANCELLED', 'PAYMENT', 'REMINDER', 'STATUS', 'REFUND');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('CONFIRMED', 'PENDING', 'COMPLETED', 'CANCELLED', 'NO_SHOW');--> statement-breakpoint
CREATE TYPE "public"."payment_method" AS ENUM('CASH', 'CARD', 'BANK_TRANSFER', 'WALLET', 'CREDIT');--> statement-breakpoint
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
CREATE TYPE "public"."user_role" AS ENUM('OWNER');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('PENDING', 'ACTIVE', 'DISABLED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."user_token_purpose" AS ENUM('EMAIL_VERIFICATION', 'PASSWORD_RESET');--> statement-breakpoint
CREATE TABLE "admin_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"admin_id" uuid NOT NULL,
	"admin_email" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"target" text NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "super_admin" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"only_one" boolean DEFAULT true NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"password_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "super_admin_only_one" UNIQUE("only_one"),
	CONSTRAINT "super_admin_one_row" CHECK ("super_admin"."only_one"),
	CONSTRAINT "super_admin_email_lowercase" CHECK ("super_admin"."email" = lower("super_admin"."email"))
);
--> statement-breakpoint
CREATE TABLE "super_admin_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"admin_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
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
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"issued_on" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"status" "invoice_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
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
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"interval" "billing_interval" DEFAULT 'MONTH' NOT NULL,
	"interval_count" smallint DEFAULT 1 NOT NULL,
	"trial_days" smallint NOT NULL,
	"grace_days" smallint DEFAULT 7 NOT NULL,
	"courts_limit" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"for_sign_ups" boolean DEFAULT false NOT NULL,
	"approved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_name_unique" UNIQUE("name"),
	CONSTRAINT "plans_sign_up_active" CHECK ("plans"."active" or not "plans"."for_sign_ups"),
	CONSTRAINT "plans_price" CHECK ("plans"."price" >= 0),
	CONSTRAINT "plans_currency_format" CHECK ("plans"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "plans_trial_days" CHECK ("plans"."trial_days" between 0 and 365),
	CONSTRAINT "plans_courts_limit" CHECK ("plans"."courts_limit" > 0),
	CONSTRAINT "plans_interval_count" CHECK ("plans"."interval_count" between 1 and 60),
	CONSTRAINT "plans_grace_days" CHECK ("plans"."grace_days" between 0 and 90)
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"facility_id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid,
	"plan" text NOT NULL,
	"terms_fixed_at" timestamp with time zone,
	"status" "subscription_status" NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"currency" text NOT NULL,
	"interval" "billing_interval" DEFAULT 'MONTH' NOT NULL,
	"interval_count" smallint DEFAULT 1 NOT NULL,
	"grace_days" smallint DEFAULT 7 NOT NULL,
	"renews_on" date NOT NULL,
	"courts_limit" integer NOT NULL,
	"card_brand" text,
	"card_last4" text,
	"card_expires" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_interval_count" CHECK ("subscriptions"."interval_count" between 1 and 60),
	CONSTRAINT "subscriptions_grace_days" CHECK ("subscriptions"."grace_days" between 0 and 90),
	CONSTRAINT "subscriptions_courts_limit" CHECK ("subscriptions"."courts_limit" > 0),
	CONSTRAINT "subscriptions_card" CHECK (num_nonnulls("subscriptions"."card_brand", "subscriptions"."card_last4", "subscriptions"."card_expires") in (0, 3) and ("subscriptions"."card_last4" is null or "subscriptions"."card_last4" ~ '^[0-9]{4}$'))
);
--> statement-breakpoint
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
	CONSTRAINT "booking_adjustments_booking_key" UNIQUE("booking_id","id"),
	CONSTRAINT "booking_adjustments_amount" CHECK ("booking_adjustments"."amount" > 0),
	CONSTRAINT "booking_adjustments_method" CHECK ("booking_adjustments"."method" is null or "booking_adjustments"."kind" = 'REFUNDED')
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
	"amount_refunded" numeric(12, 2) DEFAULT 0 NOT NULL,
	"amount_credited" numeric(12, 2) DEFAULT 0 NOT NULL,
	"cancel_charge" numeric(12, 2),
	"refund_due" numeric(12, 2) GENERATED ALWAYS AS (greatest(0, amount_paid - amount_refunded - amount_credited - coalesce(cancel_charge, price - discount_amount))) STORED NOT NULL,
	"refunded" boolean DEFAULT false NOT NULL,
	"notes" text,
	"cancel_reason" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_facility_id_id_key" UNIQUE("facility_id","id"),
	CONSTRAINT "bookings_reference_key" UNIQUE("facility_id","reference"),
	CONSTRAINT "bookings_customer_key" UNIQUE("facility_id","customer_id","id"),
	CONSTRAINT "bookings_order" CHECK ("bookings"."end_at" > "bookings"."start_at" and "bookings"."end_at"::date = "bookings"."start_at"::date),
	CONSTRAINT "bookings_amounts" CHECK ("bookings"."price" >= 0 and "bookings"."discount_amount" between 0 and "bookings"."price" and "bookings"."amount_paid" >= 0),
	CONSTRAINT "bookings_money_back" CHECK ("bookings"."amount_refunded" >= 0 and "bookings"."amount_credited" >= 0 and "bookings"."amount_refunded" + "bookings"."amount_credited" <= "bookings"."amount_paid"),
	CONSTRAINT "bookings_cancel_charge" CHECK ("bookings"."cancel_charge" is null or ("bookings"."status" = 'CANCELLED' and "bookings"."cancel_charge" >= 0))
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
	CONSTRAINT "payments_customer_key" UNIQUE("facility_id","customer_id","id"),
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
CREATE TABLE "facilities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"sports" text[] DEFAULT '{}' NOT NULL,
	"address" text DEFAULT '' NOT NULL,
	"city" text DEFAULT '' NOT NULL,
	"state" text,
	"postal_code" text,
	"country" text,
	"phone" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"website" text,
	"timezone" text NOT NULL,
	"currency" text NOT NULL,
	"default_slot_minutes" smallint DEFAULT 60 NOT NULL,
	"buffer_minutes" smallint DEFAULT 0 NOT NULL,
	"cancellation_window_hours" smallint DEFAULT 12 NOT NULL,
	"booking_lead_days" smallint DEFAULT 30 NOT NULL,
	"next_booking_number" integer DEFAULT 1001 NOT NULL,
	"daily_jobs_ran_on" date,
	"signup_courts" text,
	"signup_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "facilities_currency_format" CHECK ("facilities"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "facilities_slot_minutes" CHECK ("facilities"."default_slot_minutes" in (30, 60, 90)),
	CONSTRAINT "facilities_cancellation_window" CHECK ("facilities"."cancellation_window_hours" between 0 and 168),
	CONSTRAINT "facilities_lead_days" CHECK ("facilities"."booking_lead_days" between 1 and 365)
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
CREATE TABLE "rate_limits" (
	"key" varchar(255) PRIMARY KEY NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"expire" bigint
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"facility_id" uuid NOT NULL,
	"email" text NOT NULL,
	"pending_email" text,
	"password_hash" text,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"phone" text,
	"role" "user_role" DEFAULT 'OWNER' NOT NULL,
	"status" "user_status" NOT NULL,
	"email_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_facility_id_unique" UNIQUE("facility_id"),
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_email_lowercase" CHECK ("users"."email" = lower("users"."email")),
	CONSTRAINT "users_pending_email_lowercase" CHECK ("users"."pending_email" = lower("users"."pending_email"))
);
--> statement-breakpoint
CREATE TABLE "user_tokens" (
	"user_id" uuid NOT NULL,
	"purpose" "user_token_purpose" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_tokens_user_id_purpose_pk" PRIMARY KEY("user_id","purpose"),
	CONSTRAINT "user_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_admin_id_super_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."super_admin"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "super_admin_sessions" ADD CONSTRAINT "super_admin_sessions_admin_id_super_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."super_admin"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_requests" ADD CONSTRAINT "plan_requests_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_requests" ADD CONSTRAINT "plan_requests_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_adjustments" ADD CONSTRAINT "booking_adjustments_booking_fk" FOREIGN KEY ("facility_id","booking_id") REFERENCES "public"."bookings"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_court_fk" FOREIGN KEY ("facility_id","court_id") REFERENCES "public"."courts"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_customer_fk" FOREIGN KEY ("facility_id","customer_id") REFERENCES "public"."customers"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_discount_fk" FOREIGN KEY ("facility_id","discount_id") REFERENCES "public"."discounts"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_fk" FOREIGN KEY ("facility_id","booking_id") REFERENCES "public"."bookings"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_fk" FOREIGN KEY ("facility_id","customer_id") REFERENCES "public"."customers"("facility_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courts" ADD CONSTRAINT "courts_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_uses" ADD CONSTRAINT "credit_uses_credit_fk" FOREIGN KEY ("facility_id","customer_id","credit_id") REFERENCES "public"."customer_credits"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_uses" ADD CONSTRAINT "credit_uses_payment_fk" FOREIGN KEY ("facility_id","customer_id","payment_id") REFERENCES "public"."payments"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_booking_fk" FOREIGN KEY ("facility_id","customer_id","booking_id") REFERENCES "public"."bookings"("facility_id","customer_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_credits" ADD CONSTRAINT "customer_credits_adjustment_fk" FOREIGN KEY ("booking_id","adjustment_id") REFERENCES "public"."booking_adjustments"("booking_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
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
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_facility_id_facilities_id_fk" FOREIGN KEY ("facility_id") REFERENCES "public"."facilities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_log_at_idx" ON "admin_audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "admin_audit_log_target_idx" ON "admin_audit_log" USING btree ("target_id","at");--> statement-breakpoint
CREATE INDEX "super_admin_sessions_admin_idx" ON "super_admin_sessions" USING btree ("admin_id");--> statement-breakpoint
CREATE INDEX "billing_changes_record_idx" ON "billing_changes" USING btree ("record_id","at");--> statement-breakpoint
CREATE INDEX "invoices_facility_idx" ON "invoices" USING btree ("facility_id","issued_on");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_requests_one_open" ON "plan_requests" USING btree ("facility_id") WHERE handled_at is null;--> statement-breakpoint
CREATE INDEX "plan_requests_plan_idx" ON "plan_requests" USING btree ("plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plans_one_for_sign_ups" ON "plans" USING btree ("for_sign_ups") WHERE for_sign_ups;--> statement-breakpoint
CREATE INDEX "subscriptions_plan_idx" ON "subscriptions" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "booking_events_booking_idx" ON "booking_events" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "bookings_facility_start_idx" ON "bookings" USING btree ("facility_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_customer_idx" ON "bookings" USING btree ("customer_id","start_at");--> statement-breakpoint
CREATE INDEX "bookings_discount_idx" ON "bookings" USING btree ("discount_id");--> statement-breakpoint
CREATE INDEX "bookings_unpaid_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE status <> 'CANCELLED' and amount_paid - amount_refunded - amount_credited < total;--> statement-breakpoint
CREATE INDEX "bookings_refund_due_idx" ON "bookings" USING btree ("facility_id","start_at") WHERE refund_due > 0;--> statement-breakpoint
CREATE INDEX "bookings_start_idx" ON "bookings" USING btree ("start_at");--> statement-breakpoint
CREATE INDEX "payments_facility_received_idx" ON "payments" USING btree ("facility_id","received_at");--> statement-breakpoint
CREATE INDEX "payments_booking_idx" ON "payments" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "payments_customer_idx" ON "payments" USING btree ("customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "courts_name_key" ON "courts" USING btree ("facility_id",lower("name"));--> statement-breakpoint
CREATE INDEX "credit_uses_payment_idx" ON "credit_uses" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "customer_credits_open_idx" ON "customer_credits" USING btree ("customer_id","at") WHERE used < amount;--> statement-breakpoint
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
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
-- Written by hand from here on: what Drizzle cannot generate.
--
-- One court cannot have two bookings at the same time, unless one is cancelled.
-- The database checks it, so two requests that arrive together cannot both win.
-- btree_gist lets the index compare court ids. It is a trusted extension, so the
-- owner of the database may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_no_overlap"
  EXCLUDE USING gist ("court_id" WITH =, tsrange("start_at", "end_at") WITH &&)
  WHERE ("status" <> 'CANCELLED');
--> statement-breakpoint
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
-- The server's own role may read the Super Admin account and change its
-- password, nothing else. Only a member of the role that owns the table, which
-- the seed uses, may add or remove the row or change its email. So no request,
-- and no mistake in the server's code, can make a second administrator.
CREATE FUNCTION "protect_super_admin"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = TG_RELID), 'MEMBER')
     AND (TG_OP <> 'UPDATE' OR NEW."id" <> OLD."id" OR NEW."email" <> OLD."email" OR NEW."created_at" <> OLD."created_at") THEN
    RAISE EXCEPTION 'The Super Admin account is created only by the seed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER "plans_recorded" AFTER INSERT OR UPDATE OR DELETE ON "plans" FOR EACH ROW EXECUTE FUNCTION "record_billing_change"();
--> statement-breakpoint
CREATE TRIGGER "subscriptions_recorded" AFTER INSERT OR UPDATE OR DELETE ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION "record_billing_change"();
--> statement-breakpoint
-- What was written about money, plans and the Super Admin's decisions stays written.
CREATE TRIGGER "billing_changes_permanent" BEFORE UPDATE OR DELETE ON "billing_changes" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "payments_permanent" BEFORE UPDATE OR DELETE ON "payments" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "booking_adjustments_permanent" BEFORE UPDATE OR DELETE ON "booking_adjustments" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "credit_uses_permanent" BEFORE UPDATE OR DELETE ON "credit_uses" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "admin_audit_log_permanent" BEFORE UPDATE OR DELETE ON "admin_audit_log" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
--> statement-breakpoint
CREATE TRIGGER "credit_uses_counted" AFTER INSERT ON "credit_uses" FOR EACH ROW EXECUTE FUNCTION "use_credit"();
--> statement-breakpoint
CREATE TRIGGER "customer_credits_protected" BEFORE UPDATE OR DELETE ON "customer_credits" FOR EACH ROW EXECUTE FUNCTION "protect_credit"();
--> statement-breakpoint
CREATE TRIGGER "super_admin_protected" BEFORE INSERT OR UPDATE OR DELETE ON "super_admin" FOR EACH ROW EXECUTE FUNCTION "protect_super_admin"();
--> statement-breakpoint
-- The kinds of opportunity the daily check knows. The application cannot add a
-- kind, only change one, so every kind needs its row. The values are starting
-- points, not decisions: "approved" stays false until the Super Admin saves them.
-- There is no plan here: the Super Admin creates the first one in the panel.
INSERT INTO "opportunity_rules" ("kind", "enabled", "approved", "most_at_once", "raise_again_after_days", "settings") VALUES
  ('quietCourt', true, false, 3, 28, '{"weeks": 4, "belowPercent": 10, "periods": {"morning": {"from": "08:00", "to": "12:00"}, "afternoon": {"from": "13:00", "to": "17:00"}}, "discountPercent": 15, "expectedGainPercent": 20}'),
  ('fullEvenings', true, false, 3, 28, '{"hours": {"from": "18:00", "to": "23:00"}, "weekdaysInARow": 6, "weekendsInARow": 5, "priceIncreasePercent": 10}'),
  ('unpaidBalance', true, false, 3, 28, '{}'),
  ('lateCancellation', true, false, 3, 28, '{"lastBookings": 5, "cancelledLate": 2, "daysAhead": 7}'),
  ('lapsedRegular', true, false, 3, 28, '{"absentDays": 21, "goneAfterDays": 60, "bookings": 4, "withinWeeks": 8}');
