import { describe, expect, it } from 'vitest';
import { deterministicSources, POLICY_V1, POLICY_V1_VERSION } from './policy';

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
		expect(POLICY_V1.practice).toEqual({ success_low: 0.75, success_high: 0.85 });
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
