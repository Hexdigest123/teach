-- Written by hand: drizzle-kit does not generate triggers.
-- The audit log is append-only. An entry is never changed, never deleted and the table is never
-- emptied, except for the two cases below.
CREATE FUNCTION "audit_log_refuse_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	-- Deleting an account sets actor_id to NULL through the foreign key, which anonymises its
	-- entries. That update runs inside the trigger of the foreign key (the depth is above one),
	-- changes actor_id and nothing else, and is the only change that is allowed.
	IF pg_trigger_depth() > 1
		AND OLD.actor_id IS NOT NULL
		AND NEW.actor_id IS NULL
		AND to_jsonb(NEW) - 'actor_id' = to_jsonb(OLD) - 'actor_id' THEN
		RETURN NEW;
	END IF;
	RAISE EXCEPTION 'audit_log is append-only: an entry cannot be changed' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "audit_log_refuse_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	-- The retention job sets this for its own transaction only: SET LOCAL teach.audit_retention = 'on'.
	IF current_setting('teach.audit_retention', true) = 'on' THEN
		RETURN OLD;
	END IF;
	RAISE EXCEPTION 'audit_log is append-only: an entry cannot be deleted' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION "audit_log_refuse_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'audit_log is append-only: the table cannot be emptied' USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_update" BEFORE UPDATE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_log_refuse_update"();
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_delete" BEFORE DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_log_refuse_delete"();
--> statement-breakpoint
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_log_refuse_truncate"();
