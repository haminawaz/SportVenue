-- Written by hand: what Drizzle cannot generate.

-- Lets a GiST index compare court ids. A "trusted" extension, so the owner of the database may create it.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
-- One court cannot have two bookings at the same time, unless one is cancelled.
-- The database checks this, so two requests that arrive together cannot both succeed.
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_no_overlap"
  EXCLUDE USING gist ("court_id" WITH =, tsrange("start_at", "end_at") WITH &&)
  WHERE ("status" <> 'CANCELLED');
--> statement-breakpoint
-- Facilities that signed up before this migration get what new ones start with.
INSERT INTO "facility_hours" ("facility_id", "weekday", "closed", "opens", "closes")
  SELECT f."id", d, false, '08:00', '22:00' FROM "facilities" f CROSS JOIN generate_series(0, 6) d
  ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE "facilities" f SET "phone" = coalesce(u."phone", ''), "email" = u."email"
  FROM "users" u WHERE u."facility_id" = f."id" AND f."email" = '';
--> statement-breakpoint
INSERT INTO "subscriptions" ("facility_id", "plan", "status", "price", "currency", "interval", "renews_on", "courts_limit")
  SELECT "id", 'Starter', 'TRIALING', 79, 'USD', 'MONTH', current_date + 14, 4 FROM "facilities"
  ON CONFLICT DO NOTHING;
