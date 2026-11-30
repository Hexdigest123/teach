CREATE TABLE "account_export" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"storage_key" text,
	"bytes" bigint,
	"failure" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ready_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	CONSTRAINT "account_export_status" CHECK ("account_export"."status" in ('queued', 'building', 'ready', 'failed')),
	CONSTRAINT "account_export_ready_has_file" CHECK ("account_export"."status" <> 'ready' or ("account_export"."storage_key" is not null and "account_export"."bytes" is not null and "account_export"."expires_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "account_export" ADD CONSTRAINT "account_export_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_export_user_idx" ON "account_export" USING btree ("user_id","created_at");
--> statement-breakpoint
-- Written by hand: drizzle-kit does not generate triggers.
-- Deleting an account anonymises the entries that name it. Besides the change of `actor_id` that
-- the foreign key makes, a transaction that has set `teach.audit_anonymise` to `on` may change
-- `entity_id` and `detail` (the person's identifier and address replaced by a pseudonym) and
-- nothing else.
CREATE OR REPLACE FUNCTION "audit_log_refuse_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF pg_trigger_depth() > 1
		AND OLD.actor_id IS NOT NULL
		AND NEW.actor_id IS NULL
		AND to_jsonb(NEW) - 'actor_id' = to_jsonb(OLD) - 'actor_id' THEN
		RETURN NEW;
	END IF;
	IF current_setting('teach.audit_anonymise', true) = 'on'
		AND to_jsonb(NEW) - 'entity_id' - 'detail' = to_jsonb(OLD) - 'entity_id' - 'detail' THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'audit_log is append-only: an entry cannot be changed' USING ERRCODE = 'restrict_violation';
END;
$$;
