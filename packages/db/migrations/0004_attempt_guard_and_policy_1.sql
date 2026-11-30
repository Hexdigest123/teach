-- Written by hand: drizzle-kit does not generate triggers or data.
-- An attempt is append-only. Only the three outcome columns can change, and only once: when the
-- verdicts are resolved. A later correction (an accepted appeal) sets, for its own transaction only:
-- SET LOCAL teach.attempt_correction = 'on'.
CREATE FUNCTION "attempt_refuse_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF to_jsonb(NEW) = to_jsonb(OLD) THEN
		RETURN NEW;
	END IF;
	IF (to_jsonb(NEW) - 'outcome' - 'outcome_source' - 'fsrs_grade')
		<> (to_jsonb(OLD) - 'outcome' - 'outcome_source' - 'fsrs_grade') THEN
		RAISE EXCEPTION 'attempt is append-only: only the outcome can be written' USING ERRCODE = 'restrict_violation';
	END IF;
	IF OLD.outcome <> 'pending' AND coalesce(current_setting('teach.attempt_correction', true), '') <> 'on' THEN
		RAISE EXCEPTION 'attempt is append-only: the outcome is written once' USING ERRCODE = 'restrict_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "attempt_no_update" BEFORE UPDATE ON "attempt" FOR EACH ROW EXECUTE FUNCTION "attempt_refuse_update"();
--> statement-breakpoint
-- Policy version 1: the defaults of docs/03-learning-design.md. The same object is POLICY_V1 in
-- @teach/core, and a test compares the two. Rows of policy are immutable; a change is version 2.
INSERT INTO "policy" ("version", "params", "note")
VALUES (1, $policy${"schema_version":1,"entry_gate":{"min_attempts":4,"window":4,"min_correct_in_window":3,"min_variants":2,"max_hint_rung":1},"mastery":{"min_correct":3,"min_days":3,"min_variants":2,"min_gap_days":7,"high_confidence":3,"extra_checks_when_fragile":1},"schedule":{"algorithm":"fsrs","target_retention":0.9,"target_retention_min":0.8,"target_retention_max":0.95,"max_interval_days":180,"hard_time_factor":2,"easy_time_factor":0.5,"hard_confidence_max":2,"own_time_min_attempts":5},"diagnosis":{"max_probes":25},"practice":{"success_low":0.75,"success_high":0.85},"session":{"default_minutes":30,"introduce_only_if_due_within":0.7,"new_skills_max_share":0.3},"resolution":{"deterministic_sources":["key","cas","tests"],"lean_gate_passed":false},"game":{"check_task_xp":10,"check_correct_xp":5,"check_return_after_gap_xp":10,"check_return_gap_days":7,"check_calibrated_xp":3,"check_tasks_per_skill_per_day":3,"practice_task_xp":4,"practice_daily_cap_xp":40,"introduction_xp":15,"diagnosis_xp":30,"mock_sitting_xp":50,"quest_xp":20,"weekly_quest_xp":50,"streak_freeze_every_days":7,"streak_freezes_max":2,"board_daily_cap_xp":300}}$policy$::jsonb, 'Defaults of docs/03-learning-design.md')
ON CONFLICT ("version") DO NOTHING;
