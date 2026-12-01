import { describe, expect, it } from 'vitest';
import {
	CURRENT_POLICY_VERSION,
	deterministicSources,
	normalizePolicy,
	POLICY_V1,
	POLICY_V1_STORED,
	POLICY_V1_VERSION,
	POLICY_V2,
	POLICY_V2_STORED,
	POLICY_V2_VERSION
} from './policy';

describe('policy version 1', () => {
	it('is version 1 and carries a schema version', () => {
		expect(POLICY_V1_VERSION).toBe(1);
		expect(POLICY_V1.schema_version).toBe(1);
	});

	it('holds the thresholds of docs/03-learning-design.md', () => {
		expect(POLICY_V1.entry_gate).toEqual({
			min_attempts: 4,
			window: 4,
			min_correct_in_window: 3,
			min_variants: 2,
			max_hint_rung: 1
		});
		expect(POLICY_V1.mastery).toMatchObject({
			min_correct: 3,
			min_days: 3,
			min_variants: 2,
			min_gap_days: 7
		});
		expect(POLICY_V1.schedule).toMatchObject({
			target_retention: 0.9,
			target_retention_min: 0.8,
			target_retention_max: 0.95,
			max_interval_days: 180
		});
		expect(POLICY_V1.diagnosis.max_probes).toBe(25);
		expect(POLICY_V1.practice).toMatchObject({ success_low: 0.75, success_high: 0.85 });
		expect(POLICY_V1.session).toMatchObject({ default_minutes: 30, new_skills_max_share: 0.3 });
		expect(POLICY_V1.game).toMatchObject({
			check_task_xp: 10,
			check_correct_xp: 5,
			check_return_after_gap_xp: 10,
			check_calibrated_xp: 3,
			practice_task_xp: 4,
			practice_daily_cap_xp: 40,
			introduction_xp: 15,
			diagnosis_xp: 30,
			mock_sitting_xp: 50,
			quest_xp: 20,
			weekly_quest_xp: 50,
			streak_freezes_max: 2,
			board_daily_cap_xp: 300
		});
	});

	it('is plain JSON, so that it is stored and read back unchanged', () => {
		expect(JSON.parse(JSON.stringify(POLICY_V1))).toEqual(POLICY_V1);
	});

	it('lets lean decide only after its gate', () => {
		expect(deterministicSources(POLICY_V1).sort()).toEqual(['cas', 'key', 'tests']);
		expect(
			deterministicSources({
				resolution: { ...POLICY_V1.resolution, lean_gate_passed: true }
			}).sort()
		).toEqual(['cas', 'key', 'lean', 'tests']);
	});
});

describe('policy version 2', () => {
	it('is the current version', () => {
		expect(POLICY_V2_VERSION).toBe(2);
		expect(CURRENT_POLICY_VERSION).toBe(2);
	});

	it('holds the changes of the research review and keeps the rest of version 1', () => {
		expect(POLICY_V2.mastery.failures_to_demote).toBe(2);
		expect(POLICY_V2.schedule).toMatchObject({ algorithm: 'fsrs-6', grading: 'binary' });
		expect(POLICY_V2.diagnosis).toEqual({
			max_probes: 25,
			wrong_to_block: 2,
			block_on_confident_wrong: true,
			validation_probes: 1,
			review_at_end: true
		});
		expect(POLICY_V2.practice).toEqual({
			success_low: 0.7,
			success_high: 0.9,
			window: 12,
			min_attempts: 4
		});
		expect(POLICY_V2.relearning.max_tasks).toBe(2);
		expect(POLICY_V2.introduction.advanced_example).toBe('after_failure');
		expect(POLICY_V2.readiness.min_sittings_to_calibrate).toBe(2);
		expect(POLICY_V2.entry_gate).toEqual(POLICY_V1.entry_gate);
		expect(POLICY_V2.game).toEqual(POLICY_V1.game);
	});

	it('is plain JSON', () => {
		expect(JSON.parse(JSON.stringify(POLICY_V2))).toEqual(POLICY_V2);
	});
});

describe('normalizePolicy', () => {
	it('gives version 1 its behaviour in code for the keys its stored row lacks', () => {
		expect(normalizePolicy(POLICY_V1_STORED)).toEqual(POLICY_V1);
		expect(POLICY_V1.mastery.failures_to_demote).toBe(1);
		expect(POLICY_V1.schedule.grading).toBe('graded');
		expect(POLICY_V1.diagnosis.wrong_to_block).toBe(1);
		expect(POLICY_V1.practice.window).toBe(6);
		expect(POLICY_V1.relearning.max_tasks).toBe(0);
	});

	it('fills a key a version 2 row lacks with version 2 behaviour, not version 1', () => {
		expect(POLICY_V2_STORED.status).toBeUndefined();
		expect(normalizePolicy(POLICY_V2_STORED, 2)).toEqual(POLICY_V2);
		expect(normalizePolicy(POLICY_V2_STORED, 2).status.rules).toBe(2);
		expect(normalizePolicy(POLICY_V1_STORED, 1).status.rules).toBe(1);
	});

	it('leaves a complete row as it is', () => {
		expect(normalizePolicy(POLICY_V2)).toEqual(POLICY_V2);
	});

	it('fills single keys inside a section and keeps unknown keys', () => {
		const params = normalizePolicy({ schema_version: 1, practice: { window: 20 }, extra: 1 });
		expect(params.practice).toEqual({ ...POLICY_V1.practice, window: 20 });
		expect(params.extra).toBe(1);
		expect(normalizePolicy(null)).toEqual(POLICY_V1);
	});
});
