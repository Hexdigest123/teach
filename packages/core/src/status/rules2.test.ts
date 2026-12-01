import { describe, expect, it } from 'vitest';
import { POLICY_V1, POLICY_V2, type PolicyParams } from '../policy';
import { gradeCheck } from '../schedule';
import { attempt } from './fixtures';
import {
	defaultSkillContext,
	deriveSkill,
	dueAtOf,
	effectiveStatuses,
	makeGraph,
	type LogAttempt,
	type SkillContext,
	type SkillFold
} from './index';

const derive = (log: LogAttempt[], policy: PolicyParams, context: Partial<SkillContext> = {}) =>
	deriveSkill(log, policy, { ...defaultSkillContext, ...context });

const practice = (day: number, ok: boolean, extra: Partial<LogAttempt> = {}) =>
	attempt({
		mode: 'practice',
		outcome: ok ? 'correct' : 'incorrect',
		outcomeSource: 'key',
		day,
		...extra
	});

const consolidating = (): LogAttempt[] => [0, 0, 0, 0].map(() => practice(-3, true));

/** Three correct checks on three days with a long last gap, two variants, one at the target level. */
const masteryLog = (): LogAttempt[] => [
	attempt({ day: 0, itemLevel: 'recall' }),
	attempt({ day: 3, itemLevel: 'apply' }),
	attempt({ day: 12, itemLevel: 'apply' })
];

describe('status rules 2 (policy version 2)', () => {
	it('C1: a correct check moves a learning skill to consolidating, and its card is used', () => {
		const failed = derive(
			[attempt({ mode: 'introduce', day: 0 }), attempt({ day: 1, outcome: 'incorrect' })],
			POLICY_V2
		);
		expect(failed.fold.status).toBe('learning');
		expect(failed.reviews).toHaveLength(1);
		const passed = derive(
			[
				attempt({ mode: 'introduce', day: 0 }),
				attempt({ day: 1, outcome: 'incorrect' }),
				attempt({ day: 2 })
			],
			POLICY_V2
		);
		expect(passed.fold.status).toBe('consolidating');
		expect(passed.fold.card?.reps).toBe(2);
		expect(dueAtOf(passed.fold)).toBe(passed.fold.card?.due);
		// Version 1 had no branch: the skill stayed learning.
		expect(
			derive([attempt({ mode: 'introduce', day: 0 }), attempt({ day: 1 })], POLICY_V1).fold.status
		).toBe('learning');
	});

	it('C2: a correct check on an unseen skill makes it provisional, a second confirms it', () => {
		const once = derive([attempt({ day: 0 })], POLICY_V2);
		expect(once.fold.status).toBe('provisional');
		expect(dueAtOf(once.fold)).toBe(once.fold.since);
		expect(derive([attempt({ day: 0 }), attempt({ day: 1 })], POLICY_V2).fold.status).toBe(
			'consolidating'
		);
		expect(derive([attempt({ day: 0, outcome: 'incorrect' })], POLICY_V2).fold.status).toBe(
			'unseen'
		);
		// A probed skill needs one correct check.
		expect(
			derive([attempt({ mode: 'diagnose', day: 0 }), attempt({ day: 1 })], POLICY_V2).fold.status
		).toBe('consolidating');
		expect(derive([attempt({ day: 0 })], POLICY_V1).fold.status).toBe('consolidating');
	});

	it('C3: infers prerequisites only from a sure provisional, a consolidating or a mastered skill', () => {
		const graph = makeGraph(['a', 'b'], [{ from: 'a', to: 'b' }]);
		const folds = (log: LogAttempt[], policy: PolicyParams) =>
			new Map<string, SkillFold>([['b', derive(log, policy).fold]]);
		const unsure = [attempt({ skillId: 'b', mode: 'diagnose', confidence: 2, day: 0 })];
		const sure = [attempt({ skillId: 'b', mode: 'diagnose', confidence: 4, day: 0 })];
		expect(effectiveStatuses(folds(unsure, POLICY_V2), graph, POLICY_V2).get('a')?.status).toBe(
			'unseen'
		);
		expect(effectiveStatuses(folds(sure, POLICY_V2), graph, POLICY_V2).get('a')).toEqual({
			status: 'provisional',
			inferred: true
		});
		expect(effectiveStatuses(folds(unsure, POLICY_V1), graph, POLICY_V1).get('a')?.status).toBe(
			'provisional'
		);
		// A fragile consolidating skill still supports inference.
		const shaky = [
			...consolidating().map((a) => ({ ...a, skillId: 'b' })),
			attempt({ skillId: 'b', confidence: 1, day: 1 })
		];
		const fold = derive(shaky, POLICY_V2).fold;
		expect(fold).toMatchObject({ status: 'consolidating', fragile: true });
		expect(effectiveStatuses(new Map([['b', fold]]), graph, POLICY_V2).get('a')?.status).toBe(
			'provisional'
		);
	});

	it('C4: near an exam the gap is compared with the cap the schedule applied, in its days', () => {
		// A learner five hours behind UTC. The previous correct check at 02:00 UTC is 21:00 of the
		// day before locally; the schedule caps it at two days before the exam on the 9th.
		const at = (iso: string, localDay: string, extra: Partial<LogAttempt> = {}) =>
			attempt({ submittedAt: new Date(iso), localDay, ...extra });
		const log = [
			...consolidating(),
			at('2025-12-27T15:00:00Z', '2025-12-27', { itemLevel: 'recall' }),
			at('2026-01-06T02:00:00Z', '2026-01-05'),
			// Taken exactly when the schedule said it was due.
			at('2026-01-08T02:00:00Z', '2026-01-07')
		];
		const context = { examDate: '2026-01-09' };
		expect(derive(log, POLICY_V2, context).fold.status).toBe('mastered');
		expect(derive(log, POLICY_V1, context).fold.status).toBe('consolidating');
		// One day short of the cap is not enough.
		const early = [...log.slice(0, -1), at('2026-01-07T02:00:00Z', '2026-01-06')];
		expect(derive(early, POLICY_V2, context).fold.status).toBe('consolidating');
	});

	it('C6: a probe counts only with a deterministic verdict', () => {
		const ai = [attempt({ mode: 'diagnose', outcomeSource: 'ai', day: 0 })];
		expect(derive(ai, POLICY_V2).fold.status).toBe('unseen');
		expect(derive(ai, POLICY_V1).fold.status).toBe('provisional');
		expect(derive([attempt({ mode: 'diagnose', day: 0 })], POLICY_V2).fold.status).toBe(
			'provisional'
		);
		const selfAssessed = [attempt({ mode: 'diagnose', outcomeSource: 'ai+self', day: 0 })];
		expect(derive(selfAssessed, POLICY_V2, { selfAssessed: true }).fold.status).toBe('provisional');
	});

	it('C7: a missing confidence never counts as high', () => {
		const probe = derive([attempt({ mode: 'diagnose', confidence: null, day: 0 })], POLICY_V2);
		expect(probe.fold.fragile).toBe(true);
		const check = derive([...consolidating(), attempt({ confidence: null, day: 1 })], POLICY_V2);
		expect(check.fold.fragile).toBe(true);
		const graded = {
			...POLICY_V2,
			schedule: { ...POLICY_V2.schedule, grading: 'graded' as const }
		};
		const input = {
			outcome: 'correct' as const,
			confidence: null,
			durationMs: 60_000,
			expectedSeconds: 60
		};
		expect(gradeCheck(input, graded)).toBe(2);
		expect(gradeCheck(input, POLICY_V1)).toBe(3);
		expect(
			derive([...consolidating(), attempt({ confidence: null, day: 1 })], POLICY_V1).fold.fragile
		).toBe(false);
	});

	it('C8: stores the algorithm of the policy and refuses one the schedule does not implement', () => {
		const result = derive([attempt({ day: 0 })], POLICY_V2);
		expect(result.reviews[0]?.algorithm).toBe('fsrs-6');
		const other = { ...POLICY_V2, schedule: { ...POLICY_V2.schedule, algorithm: 'sm-2' } };
		expect(() => derive([attempt({ day: 0 })], other)).toThrow(RangeError);
		// Version 1's row says `fsrs`; its reviews keep the name of the implementation.
		expect(derive([attempt({ day: 0 })], POLICY_V1).reviews[0]?.algorithm).toBe('fsrs-6');
	});

	it('C9: binary grading gives Again or Good only', () => {
		const fast = {
			outcome: 'correct' as const,
			confidence: 4,
			durationMs: 1_000,
			expectedSeconds: 60
		};
		const slow = { ...fast, confidence: 1, durationMs: 600_000 };
		expect(gradeCheck(fast, POLICY_V2)).toBe(3);
		expect(gradeCheck(slow, POLICY_V2)).toBe(3);
		expect(gradeCheck({ ...fast, outcome: 'incorrect' }, POLICY_V2)).toBe(1);
		expect(gradeCheck(fast, POLICY_V1)).toBe(4);
		expect(gradeCheck(slow, POLICY_V1)).toBe(2);
	});

	it('C10: demotes and clears the evidence only after failures_to_demote failed checks in a row', () => {
		const mastered = [...consolidating(), ...masteryLog()];
		expect(derive(mastered, POLICY_V2).fold.status).toBe('mastered');
		const once = derive([...mastered, attempt({ day: 20, outcome: 'incorrect' })], POLICY_V2);
		expect(once.fold.status).toBe('mastered');
		expect(once.fold.card?.lapses).toBe(1);
		expect(once.fold.evidence.correct).toBe(3);
		const twice = derive(
			[
				...mastered,
				attempt({ day: 20, outcome: 'incorrect' }),
				attempt({ day: 21, outcome: 'incorrect' })
			],
			POLICY_V2
		);
		expect(twice.fold.status).toBe('consolidating');
		expect(twice.fold.evidence.correct).toBe(0);
		const between = derive(
			[
				...mastered,
				attempt({ day: 20, outcome: 'incorrect' }),
				attempt({ day: 21 }),
				attempt({ day: 22, outcome: 'incorrect' })
			],
			POLICY_V2
		);
		expect(between.fold.status).toBe('mastered');
		expect(
			derive([...mastered, attempt({ day: 20, outcome: 'incorrect' })], POLICY_V1).fold.status
		).toBe('consolidating');
	});

	it('C13: a tutored practice attempt counts neither for the entry gate nor for the level', () => {
		const tutored = [0, 0, 0, 0].map(() => practice(0, true, { tutored: true }));
		const fold = derive(tutored, POLICY_V2).fold;
		expect(fold.status).toBe('learning');
		expect(fold.practiceCount).toBe(0);
		expect(fold.levelShift).toBe(0);
	});

	it('C5: reads the expertise steps and the duration window from the policy', () => {
		const slow = { ...POLICY_V2, expertise: { shift_after: 3, max_level_shift: 1 } };
		expect(derive([practice(0, true), practice(0, true)], slow).fold.levelShift).toBe(0);
		const six = [0, 0, 0, 0, 0, 0].map(() => practice(0, true));
		expect(derive(six, slow).fold.levelShift).toBe(1);
		expect(derive(six, POLICY_V2).fold.levelShift).toBe(2);
		const narrow = { ...POLICY_V2, schedule: { ...POLICY_V2.schedule, duration_window: 2 } };
		const checks = [1, 2, 3].map((day) => attempt({ day, durationMs: day * 1000 }));
		expect(derive(checks, narrow).fold.durations).toEqual([2, 3]);
	});
});
