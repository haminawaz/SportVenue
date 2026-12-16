ALTER TABLE "subscriptions" ADD COLUMN "plan_id" uuid;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD COLUMN "terms_fixed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "plans" ADD COLUMN "active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscriptions_plan_idx" ON "subscriptions" USING btree ("plan_id");--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_sign_up_active" CHECK ("plans"."active" or not "plans"."for_sign_ups");--> statement-breakpoint
-- Written by hand. Trials that still hold the demo's values were never anybody's
-- decision: they are linked to the plan, and get its terms once it is approved.
UPDATE "subscriptions" s SET "plan_id" = p."id" FROM "plans" p WHERE p."name" = s."plan";
--> statement-breakpoint
-- All other terms were set by somebody for that facility, so they stay as they are.
UPDATE "subscriptions" SET "terms_fixed_at" = "updated_at"
  WHERE NOT ("plan" = 'Starter' AND "status" = 'TRIALING' AND "price" = 79 AND "currency" = 'USD' AND "interval" = 'MONTH' AND "courts_limit" = 4);
