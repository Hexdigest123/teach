import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { attemptModes } from '../learning';
import { POLICY_V1, type PolicyParams } from '../policy';
import { dayStart, utcDay } from '../schedule';
import { DAY, T0 } from '../status/fixtures';
import { deriveSkill, type LogAttempt } from '../status';
import {
	applyAttempt,
	comparePolicies,
	diffStates,
	foldsOf,
	recomputeCourse,
	type CourseSnapshot,
	type SkillReview,
	type SkillStateRecord
} from './index';

const course = (extra: Partial<CourseSnapshot> = {}): CourseSnapshot => ({
	skills: [
		{ id: 'a', targetLevel: 'apply', selfAssessed: false, examWeight: 3 },
		{ id: 'b', targetLevel: 'recall', selfAssessed: false, examWeight: 2 },
		{ id: 'c', targetLevel: 'analyse', selfAssessed: true, examWeight: 1 },
		{ id: 'd', targetLevel: 'apply', selfAssessed: false, examWeight: 1 }
	],
	edges: [
		{ from: 'a', to: 'b' },
		{ from: 'b', to: 'c' },
		{ from: 'a', to: 'd' }
	],
	examDate: null,
	targetRetention: null,
	...extra
});

interface Draft {
	skill: number;
	mode: (typeof attemptModes)[number];
	outcome: LogAttempt['outcome'];
	source: LogAttempt['outcomeSource'];
	confidence: number | null;
	hint: number;
	revealed: boolean;
	durationMs: number | null;
	minutes: number;
	item: number;
	level: LogAttempt['itemLevel'];
}

const draft: fc.Arbitrary<Draft> = fc.record({
	skill: fc.integer({ min: 0, max: 3 }),
	mode: fc.constantFrom(...attemptModes, 'check', 'check', 'check', 'practice', 'practice'),
	outcome: fc.constantFrom(
		'correct',
		'correct',
		'correct',
		'incorrect',
		'partial',
		'inconclusive',
		'pending'
	),
	source: fc.constantFrom('key', 'key', 'cas', 'tests', 'ai+self', 'ai', 'self', null),
	confidence: fc.constantFrom(null, 1, 2, 3, 4, 4),
	hint: fc.constantFrom(0, 0, 0, 1, 2, 4),
	revealed: fc.constantFrom(false, false, false, true),
	durationMs: fc.constantFrom(null, 5_000, 30_000, 60_000, 200_000),
	minutes: fc.integer({ min: 0, max: 60 * 24 * 90 }),
	item: fc.integer({ min: 0, max: 5 }),
	level: fc.constantFrom(null, 'recall', 'apply', 'analyse')
});

const ids = ['a', 'b', 'c', 'd'];

/** Turns drafts into a log with distinct identifiers. */
const toLog = (drafts: Draft[]): LogAttempt[] =>
	drafts.map((d, index) => {
		const submittedAt = new Date(T0 + d.minutes * 60_000);
		return {
			id: `x${String(index).padStart(5, '0')}`,
			skillId: ids[d.skill]!,
			itemId: `${ids[d.skill]}-item${d.item}`,
			mode: d.mode,
			outcome: d.outcome,
			outcomeSource: d.source,
			confidence: d.confidence,
			hintRung: d.hint,
			revealed: d.revealed,
			durationMs: d.durationMs,
			submittedAt,
			localDay: utcDay(submittedAt),
			itemLevel: d.level,
			expectedSeconds: 60,
			tutored: false,
			skipped: false
		};
	});

const logs = fc.array(draft, { minLength: 0, maxLength: 60 }).map(toLog);

/**
 * Logs that actually get somewhere: practice then checks over weeks, so that consolidating and
 * mastered states, lapses and the schedule are exercised and not just the first transition.
 */
const progressingDraft: fc.Arbitrary<Draft> = fc.record({
	skill: fc.integer({ min: 0, max: 3 }),
	mode: fc.constantFrom(
		'diagnose',
		'introduce',
		'practice',
		'practice',
		'practice',
		'check',
		'check',
		'check',
		'check',
		'mock'
	),
	outcome: fc.constantFrom(
		'correct',
		'correct',
		'correct',
		'correct',
		'incorrect',
		'partial',
		'inconclusive'
	),
	source: fc.constantFrom('key', 'key', 'key', 'cas', 'ai+self'),
	confidence: fc.constantFrom(1, 2, 3, 4, 4),
	hint: fc.constantFrom(0, 0, 0, 1),
	revealed: fc.constantFrom(false, false, false, false, true),
	durationMs: fc.constantFrom(null, 10_000, 40_000, 70_000, 300_000),
	minutes: fc.integer({ min: 0, max: 60 * 24 * 150 }),
	item: fc.integer({ min: 0, max: 3 }),
	level: fc.constantFrom('recall', 'apply', 'analyse')
});
const wanderingLogs = fc.array(progressingDraft, { minLength: 10, maxLength: 120 }).map(toLog);

/**
 * Learners who practise and then check at growing gaps, mostly correct: they reach `mastered`
 * and lapse, which the unstructured logs rarely do.
 */
const steadyLogs: fc.Arbitrary<LogAttempt[]> = fc
	.array(
		fc.record({
			skill: fc.integer({ min: 0, max: 3 }),
			gap: fc.integer({ min: 1, max: 14 }),
			ok: fc.constantFrom(true, true, true, true, true, false),
			confidence: fc.constantFrom(2, 3, 4, 4),
			item: fc.integer({ min: 0, max: 2 }),
			level: fc.constantFrom('recall', 'apply', 'analyse')
		}),
		{ minLength: 8, maxLength: 70 }
	)
	.map((steps) => {
		const clock = [0, 0, 0, 0];
		const drafts: Draft[] = [];
		for (const id of [0, 1, 2, 3]) {
			for (let i = 0; i < 4; i++) {
				drafts.push({
					skill: id,
					mode: 'practice',
					outcome: 'correct',
					source: 'ai+self',
					confidence: 3,
					hint: 0,
					revealed: false,
					durationMs: 30_000,
					minutes: i,
					item: i,
					level: 'apply'
				});
			}
		}
		for (const step of steps) {
			clock[step.skill]! += step.gap;
			drafts.push({
				skill: step.skill,
				mode: 'check',
				outcome: step.ok ? 'correct' : 'incorrect',
				source: step.skill === 2 ? 'ai+self' : 'key',
				confidence: step.confidence,
				hint: 0,
				revealed: false,
				durationMs: 40_000,
				minutes: clock[step.skill]! * 24 * 60 + 600,
				item: step.item,
				level: step.level
			});
		}
		return toLog(drafts);
	});

const progressingLogs = fc.oneof(wanderingLogs, steadyLogs);

const order = (log: LogAttempt[]) =>
	[...log].sort(
		(a, b) => a.submittedAt.getTime() - b.submittedAt.getTime() || (a.id < b.id ? -1 : 1)
	);

const sortReviews = (reviews: SkillReview[]) =>
	[...reviews].sort((a, b) => a.reviewedAt - b.reviewedAt || (a.attemptId < b.attemptId ? -1 : 1));

/** Folds the attempts one by one in the given order, as the resolving transaction does. */
function incremental(
	arrived: readonly LogAttempt[],
	snapshot: CourseSnapshot,
	policy: PolicyParams = POLICY_V1
) {
	let folds = new Map<string, import('../status').SkillFold>();
	const seen: LogAttempt[] = [];
	let reviews: SkillReview[] = [];
	let states = new Map<string, import('./index').SkillStateRecord>();
	let rebuilds = 0;
	for (const a of arrived) {
		seen.push(a);
		const applied = applyAttempt({
			folds,
			attempt: a,
			course: snapshot,
			policy,
			skillLog: () => seen.filter((x) => x.skillId === a.skillId)
		});
		folds = new Map(applied.folds);
		states = applied.states;
		if (applied.rebuilt) {
			rebuilds += 1;
			reviews = [...reviews.filter((r) => r.skillId !== a.skillId), ...applied.rebuilt];
		} else if (applied.review) {
			reviews.push(applied.review);
		}
	}
	return { states, reviews: sortReviews(reviews), rebuilds };
}

const shuffleBy = <T>(items: readonly T[], keys: readonly number[]): T[] =>
	items
		.map((item, index) => ({ item, key: keys[index % Math.max(keys.length, 1)] ?? 0, index }))
		.sort((a, b) => a.key - b.key || a.index - b.index)
		.map((entry) => entry.item);

describe('status derivation depends only on the log and the policy', () => {
	it('does not depend on the order of the log', () => {
		fc.assert(
			fc.property(
				progressingLogs,
				fc.array(fc.nat(), { minLength: 1, maxLength: 20 }),
				(log, keys) => {
					const snapshot = course();
					const direct = recomputeCourse(log, snapshot, POLICY_V1);
					const shuffled = recomputeCourse(shuffleBy(log, keys), snapshot, POLICY_V1);
					expect(shuffled.states).toEqual(direct.states);
					expect(sortReviews(shuffled.reviews)).toEqual(sortReviews(direct.reviews));
				}
			),
			{ numRuns: 150 }
		);
	});

	it('does not depend on the game section or any other part of the policy it does not read', () => {
		fc.assert(
			fc.property(progressingLogs, fc.integer({ min: 0, max: 500 }), (log, xp) => {
				const changed: PolicyParams = {
					...POLICY_V1,
					diagnosis: { ...POLICY_V1.diagnosis, max_probes: 7 },
					practice: { ...POLICY_V1.practice, success_low: 0.5, success_high: 0.6 },
					session: {
						default_minutes: 5,
						introduce_only_if_due_within: 0.1,
						new_skills_max_share: 0.1
					},
					game: { ...POLICY_V1.game, check_task_xp: xp, practice_task_xp: xp, quest_xp: xp }
				};
				expect(recomputeCourse(log, course(), changed).states).toEqual(
					recomputeCourse(log, course(), POLICY_V1).states
				);
			}),
			{ numRuns: 80 }
		);
	});

	it("does not depend on attempts of other courses, pending attempts or other skills' logs", () => {
		fc.assert(
			fc.property(progressingLogs, (log) => {
				const snapshot = course();
				const base = recomputeCourse(log, snapshot, POLICY_V1);
				const stranger: LogAttempt = { ...log[0]!, id: 'zzz', skillId: 'not-in-course' };
				const pending = log.map((a, i) => ({
					...a,
					id: `p${i}`,
					outcome: 'pending' as const,
					outcomeSource: null
				}));
				const noisy = recomputeCourse([...log, stranger, ...pending], snapshot, POLICY_V1);
				expect(noisy.states).toEqual(base.states);
				expect(noisy.reviews).toEqual(base.reviews);
				// The fold of a skill is a function of that skill's attempts alone.
				for (const id of ['a', 'b', 'd']) {
					const own = deriveSkill(
						log.filter((a) => a.skillId === id),
						POLICY_V1,
						{
							examDate: null,
							targetRetention: null,
							selfAssessed: false,
							targetLevel: id === 'b' ? 'recall' : 'apply'
						}
					);
					expect(
						base.folds.get(id) ??
							deriveSkill([], POLICY_V1, {
								examDate: null,
								targetRetention: null,
								selfAssessed: false,
								targetLevel: 'apply'
							}).fold
					).toEqual(own.fold);
				}
			}),
			{ numRuns: 60 }
		);
	});

	it('is a function of the log: the same log twice gives equal values', () => {
		fc.assert(
			fc.property(logs, (log) => {
				expect(recomputeCourse(log, course(), POLICY_V1)).toEqual(
					recomputeCourse(log, course(), POLICY_V1)
				);
			}),
			{ numRuns: 60 }
		);
	});
});

describe('incremental update equals full recompute', () => {
	it('for attempts arriving in log order', () => {
		fc.assert(
			fc.property(progressingLogs, (log) => {
				const snapshot = course();
				const full = recomputeCourse(log, snapshot, POLICY_V1);
				const inc = incremental(order(log), snapshot);
				expect(inc.states).toEqual(full.states);
				expect(inc.reviews).toEqual(sortReviews(full.reviews));
				expect(inc.rebuilds).toBe(
					// Only attempts that resolved earlier than the last one of their skill rebuild.
					0
				);
			}),
			{ numRuns: 150 }
		);
	});

	it('for attempts arriving in any order, rebuilding the skills that arrive late', () => {
		fc.assert(
			fc.property(
				progressingLogs,
				fc.array(fc.nat(), { minLength: 1, maxLength: 30 }),
				(log, keys) => {
					const snapshot = course();
					const full = recomputeCourse(log, snapshot, POLICY_V1);
					const inc = incremental(shuffleBy(log, keys), snapshot);
					expect(inc.states).toEqual(full.states);
					expect(inc.reviews).toEqual(sortReviews(full.reviews));
				}
			),
			{ numRuns: 150 }
		);
	});

	it('for arbitrary noisy logs, with an exam date and another target retention', () => {
		fc.assert(
			fc.property(logs, fc.integer({ min: 0, max: 120 }), (log, examDays) => {
				const snapshot = course({
					examDate: utcDay(T0 + examDays * DAY),
					targetRetention: 0.85
				});
				const full = recomputeCourse(log, snapshot, POLICY_V1);
				const inc = incremental(order(log), snapshot);
				expect(inc.states).toEqual(full.states);
				expect(inc.reviews).toEqual(sortReviews(full.reviews));
			}),
			{ numRuns: 100 }
		);
	});

	it('from stored rows: folds read back from skill_state continue where they stopped', () => {
		fc.assert(
			fc.property(progressingLogs, fc.nat(), (log, cut) => {
				const snapshot = course();
				const sorted = order(log);
				const point = cut % (sorted.length + 1);
				const stored = JSON.parse(
					JSON.stringify([
						...recomputeCourse(sorted.slice(0, point), snapshot, POLICY_V1).states.values()
					])
				) as SkillStateRecord[];
				let folds = foldsOf(stored);
				let states = recomputeCourse(sorted.slice(0, point), snapshot, POLICY_V1).states;
				const seen = sorted.slice(0, point);
				for (const a of sorted.slice(point)) {
					seen.push(a);
					const applied = applyAttempt({
						folds,
						attempt: a,
						course: snapshot,
						policy: POLICY_V1,
						skillLog: () => seen.filter((x) => x.skillId === a.skillId)
					});
					folds = applied.folds;
					states = applied.states;
				}
				expect(JSON.parse(JSON.stringify([...states.values()]))).toEqual(
					JSON.parse(
						JSON.stringify([...recomputeCourse(sorted, snapshot, POLICY_V1).states.values()])
					)
				);
			}),
			{ numRuns: 60 }
		);
	});
});

describe('invariants of the derived state', () => {
	it('never masters a skill without the evidence of the rule, and never schedules past the exam', () => {
		fc.assert(
			fc.property(progressingLogs, fc.integer({ min: 20, max: 150 }), (log, examDays) => {
				const examDate = utcDay(T0 + examDays * DAY);
				const snapshot = course({ examDate });
				const result = recomputeCourse(log, snapshot, POLICY_V1);
				for (const [skillId, state] of result.states) {
					if (state.status !== 'mastered') continue;
					const info = snapshot.skills.find((s) => s.id === skillId)!;
					const counted = log.filter(
						(a) =>
							a.skillId === skillId &&
							(a.mode === 'check' || a.mode === 'mock') &&
							a.outcome === 'correct' &&
							(a.outcomeSource === 'key' ||
								a.outcomeSource === 'cas' ||
								a.outcomeSource === 'tests' ||
								(info.selfAssessed && a.outcomeSource === 'ai+self'))
					);
					expect(counted.length).toBeGreaterThanOrEqual(POLICY_V1.mastery.min_correct);
					expect(new Set(counted.map((a) => a.localDay)).size).toBeGreaterThanOrEqual(
						POLICY_V1.mastery.min_days
					);
					expect(new Set(counted.map((a) => a.itemId)).size).toBeGreaterThanOrEqual(
						POLICY_V1.mastery.min_variants
					);
				}
				for (const review of result.reviews) {
					if (review.reviewedAt < dayStart(examDate)) {
						expect(review.stateAfter.due).toBeLessThan(dayStart(examDate));
					}
					expect(review.scheduledDays).toBeLessThanOrEqual(POLICY_V1.schedule.max_interval_days);
				}
			}),
			{ numRuns: 150 }
		);
	});

	it('a review exists exactly for every counted check with a conclusive outcome', () => {
		fc.assert(
			fc.property(progressingLogs, (log) => {
				const result = recomputeCourse(log, course(), POLICY_V1);
				const ids = new Set(result.reviews.map((r) => r.attemptId));
				expect(ids.size).toBe(result.reviews.length);
				for (const review of result.reviews) {
					const source = log.find((a) => a.id === review.attemptId)!;
					expect(source.mode === 'check' || source.mode === 'mock').toBe(true);
					expect(source.outcome).not.toBe('inconclusive');
					expect(source.outcome).not.toBe('pending');
					expect(source.outcome === 'correct' ? review.grade >= 2 : review.grade === 1).toBe(true);
				}
			}),
			{ numRuns: 100 }
		);
	});

	it('moves along the transitions of the status graph only', () => {
		const allowed: Record<string, string[]> = {
			unseen: ['unseen', 'provisional', 'learning', 'consolidating'],
			provisional: ['provisional', 'consolidating', 'unseen'],
			learning: ['learning', 'consolidating'],
			consolidating: ['consolidating', 'mastered'],
			mastered: ['mastered', 'consolidating']
		};
		fc.assert(
			fc.property(progressingLogs, (log) => {
				const own = order(log).filter((a) => a.skillId === 'a');
				let previous = 'unseen';
				for (let n = 1; n <= own.length; n++) {
					const status = deriveSkill(own.slice(0, n), POLICY_V1, {
						examDate: null,
						targetRetention: null,
						selfAssessed: false,
						targetLevel: 'apply'
					}).fold.status;
					expect(allowed[previous]).toContain(status);
					previous = status;
				}
			}),
			{ numRuns: 100 }
		);
	});
});

describe('recompute job logic', () => {
	const log = (): LogAttempt[] => {
		const out: LogAttempt[] = [];
		for (let i = 0; i < 4; i++) {
			const submittedAt = new Date(T0 + i * 1000);
			out.push({
				id: `p${i}`,
				skillId: 'a',
				itemId: `item${i}`,
				mode: 'practice',
				outcome: 'correct',
				outcomeSource: 'ai+self',
				confidence: 3,
				hintRung: 0,
				revealed: false,
				durationMs: 1000,
				submittedAt,
				localDay: utcDay(submittedAt),
				itemLevel: 'apply',
				expectedSeconds: 60,
				tutored: false,
				skipped: false
			});
		}
		return out;
	};

	it('reports a stored row that differs from the rebuild, and does not repair it', () => {
		const fresh = recomputeCourse(log(), course(), POLICY_V1).states;
		expect(diffStates(fresh, fresh)).toEqual([]);
		const stored = new Map(fresh);
		stored.set('a', { ...fresh.get('a')!, status: 'mastered' });
		stored.set('d', { ...fresh.get('a')!, skillId: 'd' });
		const differences = diffStates(stored, fresh);
		expect(differences).toEqual([
			{ skillId: 'a', kind: 'changed', fields: ['status'] },
			{ skillId: 'd', kind: 'extra', stored: stored.get('d') }
		]);
		stored.delete('a');
		expect(diffStates(stored, fresh)[0]).toMatchObject({ skillId: 'a', kind: 'missing' });
	});

	it('shows which skills move under a new policy version on the same log', () => {
		const stricter: PolicyParams = {
			...POLICY_V1,
			entry_gate: { ...POLICY_V1.entry_gate, min_attempts: 5 }
		};
		expect(comparePolicies(log(), course(), POLICY_V1, POLICY_V1)).toEqual([]);
		expect(comparePolicies(log(), course(), POLICY_V1, stricter)).toEqual([
			{ skillId: 'a', before: 'consolidating', after: 'learning' }
		]);
		// The infer step follows: b has no attempts, so nothing moves with it.
	});

	it('rebuilds the same rows with the game tables out of the picture', () => {
		// Game state has no parameter in derivation: the rebuild takes the log and the policy only.
		const withoutGame = recomputeCourse(log(), course(), {
			...POLICY_V1,
			game: { ...POLICY_V1.game, check_task_xp: 0 }
		});
		expect(withoutGame.states).toEqual(recomputeCourse(log(), course(), POLICY_V1).states);
	});
});

describe('the generators', () => {
	it('reach mastered skills, lapses and the schedule, so that the properties mean something', () => {
		let mastered = 0;
		let lapsed = 0;
		let reviewed = 0;
		for (const log of fc.sample(steadyLogs, 60)) {
			const result = recomputeCourse(log, course(), POLICY_V1);
			for (const state of result.states.values()) {
				if (state.status === 'mastered') mastered += 1;
				if (state.lapses > 0) lapsed += 1;
			}
			reviewed += result.reviews.length;
		}
		expect(mastered).toBeGreaterThan(20);
		expect(lapsed).toBeGreaterThan(20);
		expect(reviewed).toBeGreaterThan(500);
	});
});
