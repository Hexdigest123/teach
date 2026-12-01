import { describe, expect, it } from 'vitest';
import { POLICY_V1, type PolicyParams } from '../policy';
import { attempt, DAY } from './fixtures';
import {
	calibrationGap,
	canIntroduce,
	defaultSkillContext,
	delayedAccuracy,
	depths,
	deriveSkill,
	dueAtOf,
	effectiveStatuses,
	expertiseOf,
	makeGraph,
	masteryPassed,
	variantAccuracy,
	type LogAttempt,
	type SkillContext,
	type SkillFold
} from './index';

const derive = (log: LogAttempt[], context: Partial<SkillContext> = {}, policy = POLICY_V1) =>
	deriveSkill(log, policy, { ...defaultSkillContext, ...context });

const practice = (day: number, ok: boolean, extra: Partial<LogAttempt> = {}) =>
	attempt({
		mode: 'practice',
		outcome: ok ? 'correct' : 'incorrect',
		outcomeSource: 'ai+self',
		day,
		...extra
	});

describe('entry gate', () => {
	it('starts learning with an introduction', () => {
		expect(derive([attempt({ mode: 'introduce', day: 0 })]).fold.status).toBe('learning');
	});

	it('needs four attempts, three of the last four correct, on two variants', () => {
		const log = [practice(0, true), practice(0, true), practice(0, true)];
		expect(derive(log).fold.status).toBe('learning');
		expect(derive([...log, practice(0, true)]).fold.status).toBe('consolidating');
	});

	it('does not pass when the correct answers are one variant', () => {
		const same = (ok: boolean) => practice(0, ok, { itemId: 'only' });
		const log = [same(true), same(true), same(true), same(true)];
		expect(derive(log).fold.status).toBe('learning');
	});

	it('does not pass with two failures in the last four', () => {
		const log = [practice(0, true), practice(0, true), practice(0, false), practice(0, false)];
		expect(derive(log).fold.status).toBe('learning');
	});

	it('does not count attempts with a revealed solution or a hint above the first rung', () => {
		const log = [
			practice(0, true),
			practice(0, true),
			practice(0, true, { revealed: true }),
			practice(0, true, { hintRung: 2 })
		];
		expect(derive(log).fold.status).toBe('learning');
		const hinted = [...log.slice(0, 2), practice(0, true, { hintRung: 1 }), practice(0, true)];
		expect(derive(hinted).fold.status).toBe('consolidating');
	});

	it('does not let a check or an introduction count as practice', () => {
		const log = [practice(0, true), practice(0, true), practice(0, true)];
		const fourth = attempt({ mode: 'introduce', outcome: 'correct', day: 0 });
		expect(derive([...log, fourth]).fold.status).toBe('learning');
	});
});

/** Three correct checks on three days with a long last gap, two variants, one at the target level. */
const masteryLog = (overrides: Partial<LogAttempt>[] = [{}, {}, {}]): LogAttempt[] => [
	attempt({ day: 0, itemLevel: 'recall', ...overrides[0] }),
	attempt({ day: 3, itemLevel: 'apply', ...overrides[1] }),
	attempt({ day: 12, itemLevel: 'apply', ...overrides[2] })
];

describe('mastery rule', () => {
	const consolidating = (): LogAttempt[] => [
		practice(-3, true),
		practice(-3, true),
		practice(-3, true),
		practice(-3, true)
	];

	it('masters a skill after three correct checks on three days with a gap of seven days', () => {
		const result = derive([...consolidating(), ...masteryLog()]);
		expect(result.fold.status).toBe('mastered');
	});

	it('needs the latest gap to be at least seven days', () => {
		const short = [
			...consolidating(),
			attempt({ day: 0, itemLevel: 'recall' }),
			attempt({ day: 3 }),
			attempt({ day: 8 })
		];
		expect(derive(short).fold.status).toBe('consolidating');
	});

	it('needs three different days', () => {
		const sameDay = [
			...consolidating(),
			attempt({ day: 0, itemLevel: 'recall' }),
			attempt({ day: 0 }),
			attempt({ day: 12 })
		];
		expect(derive(sameDay).fold.status).toBe('consolidating');
	});

	it('needs two variants', () => {
		const log = masteryLog([{ itemId: 'x' }, { itemId: 'x' }, { itemId: 'x' }]);
		expect(derive([...consolidating(), ...log]).fold.status).toBe('consolidating');
	});

	it('needs one variant at the target level', () => {
		const log = masteryLog([
			{ itemLevel: 'recall' },
			{ itemLevel: 'recall' },
			{ itemLevel: 'recall' }
		]);
		expect(derive([...consolidating(), ...log]).fold.status).toBe('consolidating');
		expect(derive([...consolidating(), ...log], { targetLevel: 'recall' }).fold.status).toBe(
			'mastered'
		);
	});

	it('needs high confidence on the latest correct check, otherwise the skill is fragile', () => {
		const log = masteryLog([{}, {}, { confidence: 2 }]);
		const result = derive([...consolidating(), ...log]);
		expect(result.fold.status).toBe('consolidating');
		expect(result.fold.fragile).toBe(true);
		expect(result.fold.fragileOwed).toBe(1);
		// The extra check, answered with confidence, masters it.
		const extra = attempt({ day: 20, confidence: 4 });
		const again = derive([...consolidating(), ...log, extra]);
		expect(again.fold.status).toBe('mastered');
		expect(again.fold.fragile).toBe(false);
		expect(again.fold.fragileOwed).toBe(0);
	});

	it('does not count ai verdicts, only deterministic ones', () => {
		const log = masteryLog([
			{ outcomeSource: 'ai+self' },
			{ outcomeSource: 'ai+self' },
			{ outcomeSource: 'ai+self' }
		]);
		expect(derive([...consolidating(), ...log]).fold.status).toBe('consolidating');
	});

	it('counts ai plus self verdicts for a self-assessed skill', () => {
		const log = masteryLog([
			{ outcomeSource: 'ai+self' },
			{ outcomeSource: 'ai+self' },
			{ outcomeSource: 'ai+self' }
		]);
		const result = derive([...consolidating(), ...log], { selfAssessed: true });
		expect(result.fold.status).toBe('mastered');
		expect(result.fold.selfAssessedChecks).toBe(3);
		// Self-assessed checks feed the schedule as well.
		expect(result.reviews).toHaveLength(3);
	});

	it('ignores inconclusive checks', () => {
		const log = [
			...consolidating(),
			...masteryLog(),
			attempt({ day: 13, outcome: 'inconclusive', outcomeSource: null })
		];
		expect(derive(log).fold.status).toBe('mastered');
	});

	it('accepts a shorter gap when the exam is closer than seven days', () => {
		const log = [
			...consolidating(),
			attempt({ day: 0, itemLevel: 'recall' }),
			attempt({ day: 2 }),
			attempt({ day: 4 })
		];
		// With the exam on day 5 the longest wait the schedule allowed after day 2 is 2 days.
		expect(derive(log).fold.status).toBe('consolidating');
		const exam = new Date(Date.UTC(2026, 0, 5 + 5)).toISOString().slice(0, 10);
		expect(derive(log, { examDate: exam }).fold.status).toBe('mastered');
	});

	it('exposes the rule as a pure function of the evidence', () => {
		const fold: SkillFold = derive([...consolidating(), ...masteryLog()]).fold;
		expect(masteryPassed(fold.evidence, POLICY_V1, { examDate: null })).toBe(true);
		expect(masteryPassed({ ...fold.evidence, correct: 2 }, POLICY_V1, { examDate: null })).toBe(
			false
		);
	});
});

describe('demotion', () => {
	const mastered = (): LogAttempt[] => [
		practice(-3, true),
		practice(-3, true),
		practice(-3, true),
		practice(-3, true),
		...masteryLog()
	];

	it('returns a mastered skill to consolidating after a failed check, and counts a lapse', () => {
		const result = derive([...mastered(), attempt({ day: 40, outcome: 'incorrect' })]);
		expect(result.fold.status).toBe('consolidating');
		expect(result.fold.card?.lapses).toBe(1);
		expect(result.fold.evidence.correct).toBe(0);
	});

	it('needs fresh evidence to master again', () => {
		const log = [...mastered(), attempt({ day: 40, outcome: 'incorrect' }), attempt({ day: 41 })];
		expect(derive(log).fold.status).toBe('consolidating');
	});

	it('treats a partial answer as failed and a skipped task as incorrect', () => {
		expect(derive([...mastered(), attempt({ day: 40, outcome: 'partial' })]).fold.status).toBe(
			'consolidating'
		);
		const skipped = attempt({ day: 40, outcome: 'incorrect', confidence: 1, durationMs: null });
		expect(derive([...mastered(), skipped]).fold.status).toBe('consolidating');
	});

	it('does not demote on an inconclusive check', () => {
		const log = [...mastered(), attempt({ day: 40, outcome: 'inconclusive', outcomeSource: null })];
		expect(derive(log).fold.status).toBe('mastered');
	});
});

describe('diagnosis and confirmation', () => {
	it('makes a correctly answered probe provisional, fragile when not confident', () => {
		const sure = derive([attempt({ mode: 'diagnose', day: 0, confidence: 4 })]).fold;
		expect(sure.status).toBe('provisional');
		expect(sure.fragile).toBe(false);
		const unsure = derive([attempt({ mode: 'diagnose', day: 0, confidence: 1 })]).fold;
		expect(unsure.status).toBe('provisional');
		expect(unsure.fragile).toBe(true);
	});

	it('leaves a skill unseen after a wrong probe', () => {
		const wrong = derive([attempt({ mode: 'diagnose', outcome: 'incorrect' })]).fold;
		expect(wrong.status).toBe('unseen');
		expect(wrong.attempts).toBe(1);
	});

	it('does not change the schedule', () => {
		expect(derive([attempt({ mode: 'diagnose', day: 0 })]).fold.card).toBeNull();
	});

	it('moves a provisional skill to consolidating on a passed confirmation check', () => {
		const result = derive([attempt({ mode: 'diagnose', day: 0 }), attempt({ day: 1 })]);
		expect(result.fold.status).toBe('consolidating');
		expect(result.reviews).toHaveLength(1);
	});

	it('moves a provisional skill back to unseen on a failed confirmation check', () => {
		const result = derive([
			attempt({ mode: 'diagnose', day: 0 }),
			attempt({ day: 1, outcome: 'incorrect' })
		]);
		expect(result.fold.status).toBe('unseen');
		expect(dueAtOf(result.fold)).toBeNull();
	});

	it('is due for its confirmation as soon as it is provisional', () => {
		const result = derive([attempt({ mode: 'diagnose', day: 0 })]);
		expect(dueAtOf(result.fold)).toBe(result.fold.since);
	});
});

describe('prerequisite gate and inference', () => {
	const skills = ['a', 'b', 'c', 'd'];
	const graph = makeGraph(skills, [
		{ from: 'a', to: 'b' },
		{ from: 'b', to: 'c' },
		{ from: 'a', to: 'd' },
		{ from: 'x', to: 'a' }
	]);
	const folds = (log: LogAttempt[]) => {
		const map = new Map<string, SkillFold>();
		for (const skillId of skills) {
			map.set(skillId, derive(log.filter((entry) => entry.skillId === skillId)).fold);
		}
		return map;
	};

	it('drops edges that name an unknown skill and computes depth', () => {
		expect(graph.prerequisites.get('a')).toEqual([]);
		expect([...depths(graph)]).toEqual([
			['a', 0],
			['b', 1],
			['c', 2],
			['d', 1]
		]);
	});

	it('infers prerequisites of a skill known from the diagnosis', () => {
		const statuses = effectiveStatuses(
			folds([attempt({ skillId: 'c', mode: 'diagnose', day: 0 })]),
			graph,
			POLICY_V1
		);
		expect(statuses.get('c')).toEqual({ status: 'provisional', inferred: false });
		expect(statuses.get('b')).toEqual({ status: 'provisional', inferred: true });
		expect(statuses.get('a')).toEqual({ status: 'provisional', inferred: true });
		expect(statuses.get('d')?.status).toBe('unseen');
	});

	it('removes the inference when the confirmation check fails', () => {
		const log = [
			attempt({ skillId: 'c', mode: 'diagnose', day: 0 }),
			attempt({ skillId: 'c', day: 1, outcome: 'incorrect' })
		];
		const statuses = effectiveStatuses(folds(log), graph, POLICY_V1);
		expect(statuses.get('b')?.status).toBe('unseen');
		expect(statuses.get('a')?.status).toBe('unseen');
	});

	it('does not infer a skill that was tested', () => {
		const log = [
			attempt({ skillId: 'b', mode: 'diagnose', outcome: 'incorrect', day: 0 }),
			attempt({ skillId: 'c', mode: 'diagnose', day: 0 })
		];
		expect(effectiveStatuses(folds(log), graph, POLICY_V1).get('b')?.status).toBe('unseen');
	});

	it('introduces a skill only when its prerequisites are at least provisional', () => {
		const none = effectiveStatuses(folds([]), graph, POLICY_V1);
		expect(canIntroduce(graph, none, 'a')).toBe(true);
		expect(canIntroduce(graph, none, 'b')).toBe(false);
		const learning = effectiveStatuses(
			folds([attempt({ skillId: 'a', mode: 'introduce', day: 0 })]),
			graph,
			POLICY_V1
		);
		expect(canIntroduce(graph, learning, 'b')).toBe(false);
		const known = effectiveStatuses(
			folds([attempt({ skillId: 'a', mode: 'diagnose', day: 0 })]),
			graph,
			POLICY_V1
		);
		expect(canIntroduce(graph, known, 'b')).toBe(true);
		expect(canIntroduce(graph, known, 'a')).toBe(false);
	});

	it('lets a single override lift the gate', () => {
		const none = effectiveStatuses(folds([]), graph, POLICY_V1);
		expect(canIntroduce(graph, none, 'c', new Set(['c']))).toBe(true);
		expect(canIntroduce(graph, none, 'b', new Set(['c']))).toBe(false);
	});

	it('sets the expertise level and moves it with hint-free practice', () => {
		const none = effectiveStatuses(folds([]), graph, POLICY_V1);
		expect(expertiseOf(graph, none, 'a', undefined)).toBe('novice');
		const known = effectiveStatuses(
			folds([attempt({ skillId: 'a', mode: 'diagnose', day: 0 })]),
			graph,
			POLICY_V1
		);
		expect(expertiseOf(graph, known, 'b', undefined)).toBe('intermediate');
		expect(expertiseOf(graph, known, 'a', undefined)).toBe('advanced');
		const up = derive([practice(0, true), practice(0, true)]).fold;
		expect(up.levelShift).toBe(1);
		expect(expertiseOf(graph, none, 'a', up)).toBe('intermediate');
		const down = derive([practice(0, false), practice(0, false)]).fold;
		expect(down.levelShift).toBe(-1);
		expect(expertiseOf(graph, known, 'a', down)).toBe('intermediate');
		const hinted = derive([practice(0, true, { hintRung: 1 }), practice(0, true, { hintRung: 1 })]);
		expect(hinted.fold.levelShift).toBe(0);
	});
});

describe('policy', () => {
	it('derives the status under the policy it is given', () => {
		const strict: PolicyParams = {
			...POLICY_V1,
			entry_gate: { ...POLICY_V1.entry_gate, min_attempts: 6 }
		};
		const log = [practice(0, true), practice(0, true), practice(0, true), practice(0, true)];
		expect(derive(log).fold.status).toBe('consolidating');
		expect(derive(log, {}, strict).fold.status).toBe('learning');
	});
});

describe('progress numbers', () => {
	const counted = { policy: POLICY_V1, selfAssessed: new Set<string>() };
	const checks = [
		attempt({ skillId: 'a', day: 0, itemId: 'i1', confidence: 4, outcome: 'correct' }),
		attempt({ skillId: 'a', day: 0, itemId: 'i2', confidence: 4, outcome: 'incorrect' }),
		attempt({ skillId: 'a', day: 3, itemId: 'i1', confidence: 2, outcome: 'correct' }),
		attempt({ skillId: 'a', day: 9, itemId: 'i3', confidence: 3, outcome: 'incorrect' }),
		attempt({ skillId: 'b', day: 9, itemId: 'i4', confidence: 1, outcome: 'correct' })
	];

	it('measures delayed accuracy over checks a day or more after the previous attempt', () => {
		// day 3 (correct), day 9 on a (incorrect); the others are first or same-day attempts
		expect(delayedAccuracy(checks, counted)).toEqual({ value: 0.5, n: 2 });
	});

	it('measures variant accuracy over items not seen before', () => {
		// i1 first (correct), i2 (incorrect), i3 (incorrect), i4 (correct); the repeat of i1 is excluded
		expect(variantAccuracy(checks, counted)).toEqual({ value: 0.5, n: 4 });
	});

	it('measures the calibration gap as stated confidence minus accuracy', () => {
		const gap = calibrationGap(checks, counted);
		// stated 0.95, 0.95, 0.5, 0.75, 0.25 = mean 0.68; accuracy 3/5 = 0.6
		expect(gap.n).toBe(5);
		expect(gap.value).toBeCloseTo(0.08, 10);
	});

	it('says nothing when there is nothing to measure', () => {
		expect(delayedAccuracy([], counted)).toEqual({ value: null, n: 0 });
		expect(variantAccuracy([attempt({ mode: 'practice' })], counted)).toEqual({
			value: null,
			n: 0
		});
		expect(calibrationGap([attempt({ confidence: null })], counted)).toEqual({ value: null, n: 0 });
	});

	it('ignores session accuracy: practice does not enter any of the three numbers', () => {
		const withPractice = [...checks, practice(1, true), practice(2, true)];
		expect(delayedAccuracy(withPractice, counted).n).toBe(delayedAccuracy(checks, counted).n);
		expect(calibrationGap(withPractice, counted)).toEqual(calibrationGap(checks, counted));
	});

	it('counts only checks with a counted outcome, and leaves skips out of the calibration gap', () => {
		const ai = attempt({ skillId: 'a', day: 20, itemId: 'i9', outcomeSource: 'ai' });
		const self = attempt({ skillId: 'b', day: 20, itemId: 'i8', outcomeSource: 'ai+self' });
		const more = [...checks, ai, self];
		expect(variantAccuracy(more, counted)).toEqual(variantAccuracy(checks, counted));
		expect(variantAccuracy(more, { ...counted, selfAssessed: new Set(['b']) }).n).toBe(5);
		const skip = attempt({
			skillId: 'a',
			day: 20,
			itemId: 'i7',
			outcome: 'incorrect',
			confidence: 1,
			skipped: true
		});
		expect(calibrationGap([...checks, skip], counted)).toEqual(calibrationGap(checks, counted));
		expect(variantAccuracy([...checks, skip], counted).n).toBe(5);
	});
});

describe('timing', () => {
	it('orders attempts with equal times by identifier', () => {
		const t = new Date(Date.UTC(2026, 0, 5));
		const first = attempt({ id: 'a', submittedAt: t, localDay: '2026-01-05', mode: 'diagnose' });
		const second = attempt({ id: 'b', submittedAt: t, localDay: '2026-01-05' });
		expect(derive([second, first]).fold.status).toBe('consolidating');
		expect(DAY).toBe(86_400_000);
	});
});
