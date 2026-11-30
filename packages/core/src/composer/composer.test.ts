import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { POLICY_V1 } from '../policy';
import { DAY_MS, reviewCard, scheduleParams } from '../schedule';
import { makeGraph } from '../status';
import {
	backlogOf,
	chooseVariant,
	composeSession,
	isDue,
	orderChecks,
	selectExamSet,
	type ComposerSkill,
	type ExamCandidate
} from './index';

const now = Date.UTC(2026, 2, 10, 9);

const skill = (id: string, overrides: Partial<ComposerSkill> = {}): ComposerSkill => ({
	id,
	examWeight: 1,
	depth: 0,
	status: 'consolidating',
	dueAt: now - DAY_MS,
	card: null,
	fragileOwed: 0,
	expertise: 'novice',
	available: true,
	confusableWith: [],
	...overrides
});

const compose = (
	skills: ComposerSkill[],
	extra: Partial<Parameters<typeof composeSession>[0]> = {}
) =>
	composeSession({
		now,
		policy: POLICY_V1,
		skills,
		graph: makeGraph(
			skills.map((s) => s.id),
			[]
		),
		...extra
	});

const ids = (plan: ReturnType<typeof compose>, kind: string) =>
	plan.tasks.filter((task) => task.kind === kind).map((task) => task.skillId);

describe('due checks', () => {
	it('lists due skills and leaves out those that are not yet due or have no items', () => {
		const skills = [
			skill('due'),
			skill('later', { dueAt: now + 3 * DAY_MS }),
			skill('empty', { available: false }),
			skill('new', { status: 'unseen', dueAt: null }),
			skill('learning', { status: 'learning', dueAt: null })
		];
		expect(skills.filter((s) => isDue(s, now)).map((s) => s.id)).toEqual(['due']);
		expect(backlogOf(skills, now).map((s) => s.id)).toEqual(['due']);
		expect(ids(compose(skills), 'check')).toEqual(['due']);
	});

	it('treats provisional skills as due for their confirmation, ahead of others', () => {
		const plan = compose([
			skill('heavy', { examWeight: 9, dueAt: now - 30 * DAY_MS }),
			skill('confirm', { status: 'provisional', dueAt: null, examWeight: 0.1 })
		]);
		expect(ids(plan, 'check')).toEqual(['confirm', 'heavy']);
		expect(plan.tasks[0]).toMatchObject({ reason: 'confirmation', hideTopic: true });
	});

	it('asks again for a fragile skill', () => {
		const fragile = skill('f', { dueAt: now + 20 * DAY_MS, fragileOwed: 1 });
		expect(isDue(fragile, now)).toBe(true);
		expect(compose([fragile]).tasks[0]).toMatchObject({ reason: 'fragile' });
	});

	it('ranks by how overdue a skill is, times the exam weight', () => {
		const card = reviewCard(null, 3, now - 30 * DAY_MS, scheduleParams(POLICY_V1)).card;
		const slightly = skill('slightly', { card, dueAt: now - 1 * DAY_MS });
		const very = skill('very', { card, dueAt: now - 20 * DAY_MS });
		const weighty = skill('weighty', { card, dueAt: now - 1 * DAY_MS, examWeight: 40 });
		const order = ids(compose([slightly, very, weighty]), 'check');
		expect(order[0]).toBe('weighty');
		expect(order.indexOf('very')).toBeLessThan(order.indexOf('slightly'));
	});

	it('ranks by the chance of forgetting by the exam when there is an exam date', () => {
		const params = scheduleParams(POLICY_V1);
		const strong = reviewCard(
			reviewCard(null, 4, now - 40 * DAY_MS, params).card,
			4,
			now - 20 * DAY_MS,
			params
		).card;
		const weak = reviewCard(null, 1, now - 20 * DAY_MS, params).card;
		const skills = [
			skill('strong', { card: strong, dueAt: now - 1, examWeight: 5 }),
			skill('weak', { card: weak, dueAt: now - 1, examWeight: 5 })
		];
		const plan = compose(skills, { examDate: '2026-03-25' });
		expect(ids(plan, 'check')).toEqual(['weak', 'strong']);
	});

	it('stops at the budget and says how many due skills it did not reach', () => {
		const many = Array.from({ length: 30 }, (_, i) => skill(`s${String(i).padStart(2, '0')}`));
		const plan = compose(many);
		expect(plan.tasks.every((task) => task.kind === 'check')).toBe(true);
		expect(plan.minutes).toBeLessThanOrEqual(POLICY_V1.session.default_minutes);
		expect(plan.tasks).toHaveLength(15);
		expect(plan.due).toEqual({ count: 30, minutes: 60, deferred: 15 });
		expect(compose(many, { budgetMinutes: 10 }).tasks).toHaveLength(5);
	});

	it("uses the learner's own minutes per task", () => {
		const slow = [skill('a', { minutesPerTask: 20 }), skill('b', { minutesPerTask: 20 })];
		expect(compose(slow).tasks.map((task) => task.skillId)).toEqual(['a']);
	});
});

describe('introductions', () => {
	const graph = makeGraph(
		['a', 'b', 'c'],
		[
			{ from: 'a', to: 'b' },
			{ from: 'b', to: 'c' }
		]
	);

	it('introduces only skills whose prerequisites are at least provisional', () => {
		const skills = [
			skill('a', { status: 'consolidating', dueAt: now + 5 * DAY_MS }),
			skill('b', { status: 'unseen', dueAt: null }),
			skill('c', { status: 'unseen', dueAt: null, depth: 2 })
		];
		const plan = compose(skills, { graph });
		expect(plan.introduced).toEqual(['b']);
		expect(ids(plan, 'introduce')).toEqual(['b']);
		const learningPrereq = compose(
			[skills[0]!, { ...skills[1]!, status: 'learning' as const }, skills[2]!],
			{ graph }
		);
		expect(learningPrereq.introduced).toEqual([]);
		expect(learningPrereq.continued).toEqual(['b']);
	});

	it('lets the learner override the gate for a single skill', () => {
		const skills = [
			skill('a', { status: 'unseen', dueAt: null }),
			skill('b', { status: 'unseen', dueAt: null }),
			skill('c', { status: 'unseen', dueAt: null, depth: 2 })
		];
		const plan = compose(skills, { graph, overrides: new Set(['c']), budgetMinutes: 60 });
		expect(plan.introduced).toContain('c');
		expect(plan.introduced).toContain('a');
		expect(plan.introduced).not.toContain('b');
	});

	it('holds introductions back when the due list does not fit within 70 percent of the budget', () => {
		const due = Array.from({ length: 12 }, (_, i) => skill(`d${i}`));
		const fresh = skill('fresh', { status: 'unseen', dueAt: null });
		const held = compose([...due, fresh]);
		expect(held.introductionsHeld).toBe(true);
		expect(held.introduced).toEqual([]);
		const fits = compose([...due.slice(0, 10), fresh]);
		expect(fits.introductionsHeld).toBe(false);
		expect(fits.introduced).toEqual(['fresh']);
	});

	it('gives new skills at most 30 percent of the session', () => {
		const fresh = Array.from({ length: 10 }, (_, i) =>
			skill(`n${i}`, { status: 'unseen', dueAt: null, expertise: 'intermediate' })
		);
		const plan = compose(fresh);
		const introMinutes = plan.tasks.reduce((sum, task) => sum + task.minutes, 0);
		expect(introMinutes).toBeLessThanOrEqual(0.3 * POLICY_V1.session.default_minutes);
		expect(plan.introduced).toHaveLength(1);
	});

	it('orders the frontier by exam weight, then by depth, and continues started skills first', () => {
		const skills = [
			skill('shallow', {
				status: 'unseen',
				dueAt: null,
				examWeight: 1,
				depth: 0,
				expertise: 'advanced'
			}),
			skill('heavy', {
				status: 'unseen',
				dueAt: null,
				examWeight: 5,
				depth: 3,
				expertise: 'advanced'
			}),
			skill('started', { status: 'learning', dueAt: null, examWeight: 0.5 })
		];
		const plan = compose(skills, { budgetMinutes: 60 });
		expect(plan.tasks.map((task) => `${task.kind}:${task.skillId}`)).toEqual([
			'practice:started',
			'practice:started',
			'introduce:heavy',
			'practice:heavy',
			'practice:heavy',
			'introduce:shallow',
			'practice:shallow',
			'practice:shallow'
		]);
		const equal = compose(
			[
				skill('deep', { status: 'unseen', dueAt: null, depth: 4, expertise: 'advanced' }),
				skill('root', { status: 'unseen', dueAt: null, depth: 0, expertise: 'advanced' })
			],
			{ budgetMinutes: 60 }
		);
		expect(equal.introduced).toEqual(['root', 'deep']);
	});

	it('uses the introduction format of the expertise level and keeps a block together', () => {
		const plan = compose([skill('x', { status: 'unseen', dueAt: null, expertise: 'novice' })], {
			budgetMinutes: 60
		});
		expect(plan.tasks[0]).toMatchObject({
			kind: 'introduce',
			expertise: 'novice',
			hideTopic: false
		});
		expect(
			plan.tasks.slice(1).every((task) => task.kind === 'practice' && task.skillId === 'x')
		).toBe(true);
	});

	it('does not introduce a skill without items', () => {
		expect(
			compose([skill('x', { status: 'unseen', dueAt: null, available: false })]).tasks
		).toEqual([]);
	});
});

describe('ordering', () => {
	const task = (skillId: string) => ({ skillId });

	it('puts confusable skills next to each other and keeps the rank otherwise', () => {
		const ordered = orderChecks(
			['a', 'b', 'c', 'd', 'e'].map(task),
			new Map([
				['a', ['d']],
				['d', ['a']]
			])
		);
		expect(ordered.map((t) => t.skillId)).toEqual(['a', 'd', 'b', 'c', 'e']);
	});

	it('separates equal neighbours when it can', () => {
		const ordered = orderChecks(['a', 'a', 'b'].map(task), new Map());
		expect(ordered.map((t) => t.skillId)).toEqual(['a', 'b', 'a']);
		expect(orderChecks(['a', 'a'].map(task), new Map()).map((t) => t.skillId)).toEqual(['a', 'a']);
	});

	it('property: a permutation, confusable pairs adjacent, no equal neighbours when avoidable', () => {
		fc.assert(
			fc.property(
				fc.uniqueArray(fc.integer({ min: 0, max: 14 }), { minLength: 1, maxLength: 15 }),
				fc.array(fc.tuple(fc.integer({ min: 0, max: 14 }), fc.integer({ min: 0, max: 14 })), {
					maxLength: 5
				}),
				(skillNumbers, pairs) => {
					const confusable = new Map<string, string[]>();
					for (const [x, y] of pairs) {
						if (x === y) continue;
						confusable.set(`s${x}`, [...(confusable.get(`s${x}`) ?? []), `s${y}`]);
						confusable.set(`s${y}`, [...(confusable.get(`s${y}`) ?? []), `s${x}`]);
					}
					const ranked = skillNumbers.map((n) => task(`s${n}`));
					const ordered = orderChecks(ranked, confusable);
					expect(ordered.map((t) => t.skillId).sort()).toEqual(ranked.map((t) => t.skillId).sort());
					for (let i = 1; i < ordered.length; i++) {
						expect(ordered[i]!.skillId).not.toBe(ordered[i - 1]!.skillId);
					}
					// Every group of connected confusable skills is contiguous.
					const present = new Set(ordered.map((t) => t.skillId));
					for (const [x, others] of confusable) {
						if (!present.has(x)) continue;
						const present2 = others.filter((other) => present.has(other));
						if (present2.length === 0) continue;
						const positions = ordered.map((t) => t.skillId);
						const group = new Set([x]);
						let grew = true;
						while (grew) {
							grew = false;
							for (const member of [...group]) {
								for (const other of confusable.get(member) ?? []) {
									if (present.has(other) && !group.has(other)) {
										group.add(other);
										grew = true;
									}
								}
							}
						}
						const places = positions.map((id, i) => (group.has(id) ? i : -1)).filter((i) => i >= 0);
						expect(places[places.length - 1]! - places[0]!).toBe(places.length - 1);
					}
				}
			),
			{ numRuns: 200 }
		);
	});

	it('hides topic names on every check and puts confusable skills side by side in a plan', () => {
		const skills = [
			skill('mle', { confusableWith: ['map'], examWeight: 5 }),
			skill('x', { examWeight: 3 }),
			skill('map', { confusableWith: ['mle'], examWeight: 1 })
		];
		const plan = compose(skills);
		expect(ids(plan, 'check')).toEqual(['mle', 'map', 'x']);
		expect(plan.tasks.every((t) => t.hideTopic)).toBe(true);
	});
});

describe('variants', () => {
	it('prefers an unseen variant, otherwise the one seen longest ago', () => {
		expect(
			chooseVariant(
				[
					{ itemId: 'a', lastSeenAt: 100 },
					{ itemId: 'b', lastSeenAt: null },
					{ itemId: 'c', lastSeenAt: 50 }
				],
				1
			)
		).toBe('b');
		expect(
			chooseVariant(
				[
					{ itemId: 'a', lastSeenAt: 100 },
					{ itemId: 'c', lastSeenAt: 50 }
				],
				1
			)
		).toBe('c');
		expect(chooseVariant([], 1)).toBeNull();
	});

	it('is replayable and spreads over equals', () => {
		const pool = Array.from({ length: 8 }, (_, i) => ({ itemId: `i${i}`, lastSeenAt: null }));
		expect(chooseVariant(pool, 5)).toBe(chooseVariant(pool, 5));
		expect(
			new Set(Array.from({ length: 40 }, (_, seed) => chooseVariant(pool, seed))).size
		).toBeGreaterThan(3);
	});
});

describe('exam mode selection', () => {
	const blueprint = [
		{ skillId: 'a', answerType: 'math' as const, points: 10 },
		{ skillId: 'a', answerType: 'math' as const, points: 10 },
		{ skillId: 'b', answerType: 'choice' as const, points: 10 },
		{ skillId: 'c', answerType: 'matrix' as const, points: 20 }
	];
	const pool = (
		skillId: string,
		answerType: ExamCandidate['answerType'],
		n: number,
		seen = false
	) =>
		Array.from({ length: n }, (_, i): ExamCandidate => ({
			itemId: `${skillId}-${answerType}-${i}`,
			skillId,
			answerType,
			lastSeenAt: seen ? 1000 + i : null
		}));
	const candidates = [
		...pool('a', 'math', 8),
		...pool('b', 'choice', 8),
		...pool('c', 'matrix', 8),
		...pool('a', 'choice', 4)
	];

	it('matches the distribution of skills by points', () => {
		const picked = selectExamSet({ blueprint, candidates, count: 10, seed: 1 });
		expect(picked.shortfall).toBe(0);
		const count = (skillId: string) =>
			picked.itemIds.filter((id) => id.startsWith(`${skillId}-`)).length;
		expect([count('a'), count('b'), count('c')]).toEqual([4, 2, 4]);
		expect(new Set(picked.itemIds).size).toBe(10);
	});

	it('matches the distribution of answer types', () => {
		const picked = selectExamSet({ blueprint, candidates, count: 4, seed: 2 });
		expect(picked.itemIds.filter((id) => id.includes('-math-'))).toHaveLength(2);
		expect(picked.itemIds.filter((id) => id.includes('-matrix-'))).toHaveLength(1);
		expect(picked.itemIds.filter((id) => id.includes('-choice-'))).toHaveLength(1);
	});

	it('prefers items the learner has not seen', () => {
		const mixed = [
			...pool('a', 'math', 3, true),
			...pool('a', 'math', 3).map((c) => ({ ...c, itemId: `new-${c.itemId}` }))
		];
		const picked = selectExamSet({
			blueprint: [{ skillId: 'a', answerType: 'math', points: 1 }],
			candidates: mixed,
			count: 3,
			seed: 3
		});
		expect(picked.itemIds.every((id) => id.startsWith('new-'))).toBe(true);
	});

	it('makes up a short cell from the same skill with another answer type, then from other cells', () => {
		const thin = [
			...pool('a', 'math', 1),
			...pool('a', 'choice', 3),
			...pool('b', 'choice', 8),
			...pool('c', 'matrix', 8)
		];
		const picked = selectExamSet({ blueprint, candidates: thin, count: 10, seed: 1 });
		expect(picked.shortfall).toBe(0);
		expect(picked.itemIds.filter((id) => id.startsWith('a-'))).toHaveLength(4);
		const tiny = selectExamSet({
			blueprint,
			candidates: pool('b', 'choice', 2),
			count: 8,
			seed: 1
		});
		expect(tiny.itemIds).toHaveLength(2);
		expect(tiny.shortfall).toBe(6);
	});

	it('is deterministic for a seed and handles empty input', () => {
		const first = selectExamSet({ blueprint, candidates, count: 6, seed: 9 });
		expect(selectExamSet({ blueprint, candidates, count: 6, seed: 9 })).toEqual(first);
		expect(selectExamSet({ blueprint: [], candidates, count: 6, seed: 9 })).toEqual({
			itemIds: [],
			shortfall: 6
		});
		expect(selectExamSet({ blueprint, candidates, count: 0, seed: 9 }).itemIds).toEqual([]);
	});
});
