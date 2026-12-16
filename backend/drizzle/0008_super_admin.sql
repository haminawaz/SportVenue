ALTER TYPE "public"."user_status" ADD VALUE 'REJECTED';--> statement-breakpoint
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
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_admin_id_super_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."super_admin"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "super_admin_sessions" ADD CONSTRAINT "super_admin_sessions_admin_id_super_admin_id_fk" FOREIGN KEY ("admin_id") REFERENCES "public"."super_admin"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_audit_log_at_idx" ON "admin_audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "admin_audit_log_target_idx" ON "admin_audit_log" USING btree ("target_id","at");--> statement-breakpoint
CREATE INDEX "super_admin_sessions_admin_idx" ON "super_admin_sessions" USING btree ("admin_id");--> statement-breakpoint
-- Written by hand: what Drizzle cannot generate.
--
-- The server's own role may read the account and change its password, nothing
-- else. Only a member of the role that owns the table, which the seed uses, may
-- add or remove the row or change its email. So no request, and no mistake in
-- the server's code, can make a second administrator.
CREATE FUNCTION "protect_super_admin"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT pg_has_role(current_user, (SELECT relowner FROM pg_class WHERE oid = TG_RELID), 'MEMBER')
     AND (TG_OP <> 'UPDATE' OR NEW."id" <> OLD."id" OR NEW."email" <> OLD."email" OR NEW."created_at" <> OLD."created_at") THEN
    RAISE EXCEPTION 'The Super Admin account is created only by the seed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
--> statement-breakpoint
CREATE TRIGGER "super_admin_protected" BEFORE INSERT OR UPDATE OR DELETE ON "super_admin" FOR EACH ROW EXECUTE FUNCTION "protect_super_admin"();
--> statement-breakpoint
CREATE TRIGGER "admin_audit_log_permanent" BEFORE UPDATE OR DELETE ON "admin_audit_log" FOR EACH ROW EXECUTE FUNCTION "refuse_change"();
