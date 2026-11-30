import { emptyFold, entryGatePassed, masteryPassed, POLICY_V1, type SkillFold } from '@teach/core';
import { describe, expect, it } from 'vitest';
import { unmetRules } from './unmet.ts';

const none = { examDate: null };
const fold = (change: Partial<SkillFold>): SkillFold => ({ ...emptyFold(), ...change });

describe('the rules that are still unmet', () => {
	it('says what an unseen and a provisional skill need', () => {
		expect(unmetRules(emptyFold(), 'unseen', POLICY_V1, none)).toEqual([{ code: 'introduce' }]);
		expect(unmetRules(emptyFold(), 'provisional', POLICY_V1, none)).toEqual([{ code: 'confirm' }]);
	});

	it('counts what the entry gate lacks, and agrees with it', () => {
		const empty = fold({ status: 'learning' });
		const rules = unmetRules(empty, 'learning', POLICY_V1, none);
		expect(rules.map((rule) => rule.code)).toEqual(['attempts', 'recent', 'practice_variants']);
		expect(entryGatePassed(empty, POLICY_V1)).toBe(false);

		const gate = POLICY_V1.entry_gate;
		const practice = Array.from({ length: gate.min_attempts }, (_, index) => ({
			ok: true,
			item: `item-${index % gate.min_variants}`
		}));
		const passed = fold({
			status: 'learning',
			practiceCount: practice.length,
			practice: practice as SkillFold['practice']
		});
		expect(entryGatePassed(passed, POLICY_V1)).toBe(true);
		expect(unmetRules(passed, 'learning', POLICY_V1, none)).toEqual([]);
	});

	it('names the single missing step of a consolidating skill, and agrees with the mastery rule', () => {
		const rule = POLICY_V1.mastery;
		const days = ['2026-01-01', '2026-01-09', '2026-01-20', '2026-02-01', '2026-02-20'];
		const items = ['a', 'b', 'c', 'd', 'e'];
		const evidence = {
			correct: rule.min_correct,
			days: days.slice(0, rule.min_days),
			items: items.slice(0, rule.min_variants),
			atTarget: true,
			lastCorrectDay: '2026-02-20',
			prevCorrectDay: '2026-01-01',
			lastCorrectConfidence: 4
		};
		const ready = fold({ status: 'consolidating', evidence });
		expect(masteryPassed(ready.evidence, POLICY_V1, none)).toBe(true);
		expect(unmetRules(ready, 'consolidating', POLICY_V1, none)).toEqual([]);

		const oneDay = fold({
			status: 'consolidating',
			evidence: { ...evidence, days: evidence.days.slice(0, rule.min_days - 1) }
		});
		expect(masteryPassed(oneDay.evidence, POLICY_V1, none)).toBe(false);
		expect(unmetRules(oneDay, 'consolidating', POLICY_V1, none)).toEqual([
			{ code: 'days', missing: 1 }
		]);

		const unsure = fold({
			status: 'consolidating',
			evidence: { ...evidence, lastCorrectConfidence: 2 }
		});
		expect(unmetRules(unsure, 'consolidating', POLICY_V1, none)).toEqual([{ code: 'confidence' }]);
	});

	it('has nothing left for a mastered skill', () => {
		expect(unmetRules(emptyFold(), 'mastered', POLICY_V1, none)).toEqual([]);
	});
});
