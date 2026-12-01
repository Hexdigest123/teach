import { describe, expect, it } from 'vitest';
import {
	afterRound,
	rankItems,
	introductionReady,
	readyNodeKeys,
	retryItems,
	reviewGroups,
	reviewOrder,
	skillLessonItems,
	spreadAcross,
	testOutFailed,
	testOutMistakes,
	type LessonCandidate
} from './lesson-rules.ts';
import { parsePlan, planJson } from './plan.ts';

const answer = (itemId: string, outcome: string, revealed = false) => ({
	itemId,
	outcome,
	revealed
});

const candidate = (
	itemId: string,
	purpose: LessonCandidate['purpose'],
	patch: Partial<LessonCandidate> = {}
): LessonCandidate => ({
	itemId,
	skillId: 's1',
	purpose,
	heldout: false,
	source: 'generated',
	...patch
});

describe('retry rounds', () => {
	it('brings back wrong, partial, skipped and revealed tasks in the order served', () => {
		const attempts = [
			answer('a', 'correct'),
			answer('b', 'incorrect'),
			answer('c', 'partial'),
			answer('d', 'correct', true),
			answer('e', 'pending'),
			answer('f', 'inconclusive')
		];
		// Pending and inconclusive verdicts are not wrong; an unanswered task (g) does not come back.
		expect(retryItems(['a', 'b', 'c', 'd', 'e', 'f', 'g'], attempts)).toEqual(['b', 'c', 'd']);
	});

	it('lets a task the learner flagged as faulty drop out, and passes when only such tasks are wrong', () => {
		const attempts = [answer('a', 'incorrect'), answer('b', 'incorrect')];
		expect(retryItems(['a', 'b'], attempts, new Set(['a']))).toEqual(['b']);
		// A task whose checker is broken never comes out right: flagged, it no longer holds the lesson.
		expect(
			afterRound({ round: 4, replay: false }, ['a'], [answer('a', 'incorrect')], new Set(['a']))
		).toEqual({ next: 'pass', record: true });
	});

	it('starts the next round with the tasks still wrong, and passes when none is', () => {
		const lesson = { round: 1, replay: false };
		expect(
			afterRound(lesson, ['a', 'b'], [answer('a', 'correct'), answer('b', 'incorrect')])
		).toEqual({ next: 'retry', itemIds: ['b'], round: 2 });
		expect(afterRound({ round: 2, replay: false }, ['b'], [answer('b', 'correct')])).toEqual({
			next: 'pass',
			record: true
		});
		// A replay passes as well but records nothing.
		expect(afterRound({ round: 1, replay: true }, ['a'], [answer('a', 'correct')])).toEqual({
			next: 'pass',
			record: false
		});
	});
});

describe('test-out', () => {
	it('counts incorrect and partial answers and fails at the third', () => {
		const two = [answer('a', 'incorrect'), answer('b', 'partial'), answer('c', 'correct')];
		expect(testOutMistakes(two)).toBe(2);
		expect(testOutFailed({ maxMistakes: 2 }, two)).toBe(false);
		expect(testOutFailed({ maxMistakes: 2 }, [...two, answer('d', 'incorrect')])).toBe(true);
		expect(testOutFailed({ maxMistakes: 2 }, [...two, answer('d', 'pending')])).toBe(false);
	});

	it('spreads its tasks across the skills: round robin, or evenly when there are more skills than tasks', () => {
		expect(spreadAcross([['a1', 'a2', 'a3'], ['b1'], [], ['c1', 'c2']], 5)).toEqual([
			'a1',
			'b1',
			'c1',
			'a2',
			'c2'
		]);
		expect(spreadAcross([['a1'], ['b1']], 12)).toEqual(['a1', 'b1']);
		const many = Array.from({ length: 24 }, (_, i) => [`s${i}`]);
		expect(spreadAcross(many, 12)).toEqual(Array.from({ length: 12 }, (_, i) => `s${i * 2}`));
	});
});

describe('the tasks of a lesson', () => {
	const pool = [
		candidate('check-1', 'check'),
		candidate('practice-seen', 'practice'),
		candidate('practice-new', 'practice'),
		candidate('probe', 'probe'),
		candidate('example', 'worked_example'),
		candidate('held', 'practice', { heldout: true }),
		candidate('exam-practice', 'practice', { source: 'exam' }),
		candidate('other-skill', 'practice', { skillId: 's2' })
	];
	const seen = new Map([['practice-seen', 1000]]);

	it('takes probes, worked examples and practice for an introduction, unseen first', () => {
		expect(skillLessonItems('intro', 's1', pool, seen)).toEqual([
			'probe',
			'example',
			'practice-new'
		]);
	});

	it('takes practice items first for a practice lesson, then anything, never a held-out one', () => {
		expect(skillLessonItems('practice', 's1', pool, seen)).toEqual([
			'practice-new',
			'practice-seen',
			'check-1',
			'probe',
			'example'
		]);
	});

	it('takes check items for a check, then practice items, and nothing else', () => {
		expect(skillLessonItems('check', 's1', pool, seen)).toEqual([
			'check-1',
			'practice-new',
			'practice-seen'
		]);
	});

	it('serves what was seen longest ago first among seen items', () => {
		const ranked = rankItems(
			[candidate('late', 'check'), candidate('early', 'check')],
			['check'],
			new Map([
				['late', 2000],
				['early', 1000]
			])
		);
		expect(ranked.map((entry) => entry.itemId)).toEqual(['early', 'late']);
	});

	it('orders the skills of a review: due first, then weak, then the rest', () => {
		const now = 10_000;
		const states = [
			{ skillId: 'fine', dueAt: new Date(50_000), fragile: false, stability: 30 },
			{ skillId: 'shaky', dueAt: new Date(50_000), fragile: false, stability: 2 },
			{ skillId: 'fragile', dueAt: new Date(50_000), fragile: true, stability: 40 },
			{ skillId: 'due-late', dueAt: new Date(9_000), fragile: false, stability: 10 },
			{ skillId: 'due-early', dueAt: new Date(1_000), fragile: false, stability: 10 }
		];
		expect(reviewOrder(['fine', 'shaky', 'fragile', 'due-late', 'due-early'], states, now)).toEqual(
			['due-early', 'due-late', 'fragile', 'shaky', 'fine']
		);
	});
});

describe('which lessons of the path can be taken', () => {
	const pool = [
		// s1 has only tasks no lesson serves: held out for a mock, an old exam task as practice.
		candidate('held', 'check', { heldout: true }),
		candidate('exam-practice', 'practice', { source: 'exam' }),
		// s2 has a probe only: every lesson of it takes that, the check and review as a fallback.
		candidate('probe', 'probe', { skillId: 's2' })
	];
	const units = [
		{ id: 'u1', skillIds: ['s1', 's2', 's3'] },
		{ id: 'u2', skillIds: ['s1', 's3'] }
	];

	it('marks a node ready exactly when its lesson would serve a task', () => {
		expect([...readyNodeKeys(units, pool)].sort()).toEqual(
			[
				'skill:s2:intro',
				'skill:s2:practice-1',
				'skill:s2:practice-2',
				'skill:s2:check',
				'unit:u1:review'
			].sort()
		);
		expect(skillLessonItems('intro', 's1', pool, new Map())).toEqual([]);
	});

	it('makes an introduction ready by its own steps, without a task for a round', () => {
		// An old exam task as a worked example with two steps and its solution: no lesson serves
		// it as a task, but the faded example of an intermediate learner is cut from it.
		const example = candidate('exam-example', 'worked_example', {
			skillId: 's3',
			source: 'exam',
			workedSteps: 2,
			hasSolution: true
		});
		expect(skillLessonItems('intro', 's3', [example], new Map())).toEqual([]);
		expect(introductionReady('s3', [example])).toBe(true);
		expect([...readyNodeKeys([{ id: 'u1', skillIds: ['s3'] }], [example])]).toEqual([
			'skill:s3:intro'
		]);
		// Without its steps, or held out for a mock, it introduces nothing.
		expect(introductionReady('s3', [{ ...example, workedSteps: 1 }])).toBe(false);
		expect(introductionReady('s3', [{ ...example, heldout: true }])).toBe(false);
	});

	it('lets a review fall back to what the check of a skill would take', () => {
		expect(reviewGroups(['s1', 's2'], pool, new Map())).toEqual([[], ['probe']]);
	});
});

describe('the plan of a lesson', () => {
	it('keeps the lesson and the test-out, and reads an older plan without them', () => {
		const lesson = {
			nodeKey: 'skill:s1:practice-1',
			kind: 'practice' as const,
			round: 2,
			replay: true
		};
		const plan = parsePlan(
			planJson({ itemIds: ['a'], lesson, testOut: { unitId: 'u', maxMistakes: 2 } })
		);
		expect(plan.lesson).toEqual(lesson);
		expect(plan.testOut).toEqual({ unitId: 'u', maxMistakes: 2 });
		expect(parsePlan({ itemIds: ['a'] })).toMatchObject({
			lesson: null,
			testOut: null,
			hub: false
		});
		expect(parsePlan({ lesson: { nodeKey: 'unit:u:chest', kind: 'chest' } }).lesson).toBeNull();
	});
});
