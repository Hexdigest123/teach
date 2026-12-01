import { describe, expect, it } from 'vitest';
import { POLICY_V2 } from '../policy';
import type { CourseSnapshot } from '../recompute';
import { retrievability } from '../schedule/fsrs';
import { attempt } from '../status/fixtures';
import type { LogAttempt } from '../status';
import { learningCurves } from './curves';
import { inferenceAccuracy } from './diagnosis';
import { edgeValidity } from './edges';
import { masteryEquity, paceThirds } from './equity';
import { bandCalibration, predictedAtReview, recallCalibration } from './recall';
import { replayLearner, type MasteryEpisode, type Opportunity } from './replay';

const course: CourseSnapshot = {
	skills: [
		{ id: 'base', targetLevel: 'apply', selfAssessed: false, examWeight: 1 },
		{ id: 'top', targetLevel: 'apply', selfAssessed: false, examWeight: 1 }
	],
	edges: [{ from: 'base', to: 'top' }],
	examDate: null,
	targetRetention: null
};

/** Four counted practice tasks on two variants: the entry gate to consolidating. */
const gate = (skillId: string, day: number): LogAttempt[] =>
	[1, 2, 3, 4].map((n) =>
		attempt({ skillId, mode: 'practice', itemId: `${skillId}-p${n % 2}`, day, confidence: null })
	);

const check = (skillId: string, day: number, itemId: string, correct = true): LogAttempt =>
	attempt({ skillId, day, itemId, confidence: 4, outcome: correct ? 'correct' : 'incorrect' });

describe('replayLearner', () => {
	const mastered = [
		...gate('base', 0),
		check('base', 1, 'c1'),
		check('base', 2, 'c2'),
		check('base', 10, 'c3')
	];

	it('notes when a skill was first mastered, after how many counted checks', () => {
		const trace = replayLearner(mastered, course, POLICY_V2);
		expect(trace.episodes).toEqual([
			{ skillId: 'base', pace: 3, diagnosis: null, later: { answers: 0, hits: 0 } }
		]);
	});

	it('counts only delayed checks on new variants after mastery', () => {
		const log = [
			...mastered,
			check('base', 10, 'c4'), // same day as the previous attempt: not delayed
			check('base', 12, 'c1'), // seen before
			check('base', 14, 'c5', false), // delayed, new: counts, wrong
			check('base', 16, 'c6') // delayed, new: counts, right
		];
		const [episode] = replayLearner(log, course, POLICY_V2).episodes;
		expect(episode!.later).toEqual({ answers: 2, hits: 1 });
	});

	it('groups by the diagnosis only for a learner who took one', () => {
		const probe = attempt({ skillId: 'base', mode: 'diagnose', day: -1, outcome: 'incorrect' });
		const [episode] = replayLearner([probe, ...mastered], course, POLICY_V2).episodes;
		expect(episode!.diagnosis).toBe('probed_unknown');
		const other = attempt({ skillId: 'top', mode: 'diagnose', day: -1, outcome: 'correct' });
		const [second] = replayLearner([other, ...mastered], course, POLICY_V2).episodes;
		expect(second!.diagnosis).toBe('not_probed');
	});

	it('numbers practice, check and mock tasks per skill; help beyond the gate is an error', () => {
		const log = [
			attempt({ skillId: 'top', mode: 'introduce', day: 0 }),
			attempt({ skillId: 'top', mode: 'practice', day: 0, hintRung: 2 }),
			attempt({ skillId: 'top', mode: 'practice', day: 0, revealed: true }),
			attempt({ skillId: 'top', mode: 'practice', day: 0, outcome: 'incorrect' }),
			attempt({ skillId: 'top', mode: 'practice', day: 0, hintRung: 1 })
		];
		const trace = replayLearner(log, course, POLICY_V2);
		expect(trace.opportunities.map((o) => [o.opportunity, o.error])).toEqual([
			[1, true],
			[2, true],
			[3, true],
			[4, false]
		]);
	});

	it('records whether the prerequisite was known at each counted check on the dependant', () => {
		const log = [
			check('top', 0, 't1', false), // base untested, top unseen: not known
			...gate('base', 1),
			check('top', 2, 't2') // base consolidating: known
		];
		const trace = replayLearner(log, course, POLICY_V2);
		expect(trace.prerequisites).toEqual([
			{ from: 'base', to: 'top', prerequisiteKnown: false, failed: true },
			{ from: 'base', to: 'top', prerequisiteKnown: true, failed: false }
		]);
	});

	it('counts an inferred prerequisite as known', () => {
		const log = [
			attempt({ skillId: 'top', mode: 'diagnose', day: 0, outcome: 'correct' }),
			check('top', 1, 't1')
		];
		const trace = replayLearner(log, course, POLICY_V2);
		expect(trace.prerequisites[0]!.prerequisiteKnown).toBe(true);
	});
});

const episode = (
	pace: number,
	answers: number,
	hits: number,
	diagnosis: MasteryEpisode['diagnosis'] = null
): MasteryEpisode => ({
	skillId: 's',
	pace,
	diagnosis,
	later: { answers, hits }
});

describe('masteryEquity', () => {
	it('cuts the paces into thirds, equal paces together', () => {
		expect(paceThirds([1, 2, 3, 4, 5, 6])).toEqual([2, 4]);
		expect(paceThirds([3, 3])).toBeNull();
	});

	it('flags a gap of 15 points when every group has 5 answers', () => {
		const result = masteryEquity([episode(3, 10, 9), episode(5, 10, 8), episode(9, 10, 6)]);
		expect(result.pace.groups.map((g) => g.group)).toEqual(['fast', 'middle', 'slow']);
		expect(result.pace.gap).toBe(30);
		expect(result.pace.verdict).toBe('gap');
	});

	it('does not judge when a group has fewer than 5 answers, and hides its rate', () => {
		const result = masteryEquity([episode(3, 10, 9), episode(5, 10, 8), episode(9, 4, 0)]);
		expect(result.pace.verdict).toBe('insufficient');
		expect(result.pace.groups[2]!.accuracy).toBeNull();
	});

	it('calls groups within 15 points even, and leaves out learners without a diagnosis', () => {
		const result = masteryEquity([
			episode(3, 10, 9, 'probed_known'),
			episode(5, 10, 8, 'not_probed'),
			episode(9, 10, 1)
		]);
		expect(result.diagnosis.groups.map((g) => g.group)).toEqual(['probed_known', 'not_probed']);
		expect(result.diagnosis.verdict).toBe('even');
	});
});

const opportunities = (
	skillId: string,
	errorsPerOpportunity: number[],
	learners = 10
): Opportunity[] =>
	errorsPerOpportunity.flatMap((errors, index) =>
		Array.from({ length: learners }, (_, n) => ({
			skillId,
			opportunity: index + 1,
			error: n < errors
		}))
	);

describe('learningCurves', () => {
	it('flags a skill whose error rate does not fall', () => {
		const rows = learningCurves(
			[...opportunities('down', [8, 6, 4, 2]), ...opportunities('flat', [5, 5, 5, 5])],
			['down', 'flat', 'none']
		);
		expect(rows.map((r) => [r.skillId, r.verdict])).toEqual([
			['flat', 'flat'],
			['down', 'falling'],
			['none', 'insufficient']
		]);
		expect(rows[1]!.drop).toBe(60);
		expect(rows[1]!.firstErrorRate).toBe(0.8);
	});

	it('leaves out opportunities with fewer than 5 answers', () => {
		const [row] = learningCurves(opportunities('s', [3, 2, 1], 4), ['s']);
		expect(row!.verdict).toBe('insufficient');
		expect(row!.points.every((p) => p.errorRate === null)).toBe(true);
	});
});

describe('edgeValidity', () => {
	const observe = (known: boolean, answers: number, failures: number) =>
		Array.from({ length: answers }, (_, n) => ({
			from: 'a',
			to: 'b',
			prerequisiteKnown: known,
			failed: n < failures
		}));

	it('marks an edge predictive when not knowing the prerequisite raises failure by 10 points', () => {
		const [row] = edgeValidity(
			[{ from: 'a', to: 'b' }],
			[...observe(true, 10, 2), ...observe(false, 10, 6)]
		);
		expect(row).toMatchObject({ difference: 40, verdict: 'predictive' });
	});

	it('marks an edge without value as a candidate to remove', () => {
		const [row] = edgeValidity(
			[{ from: 'a', to: 'b' }],
			[...observe(true, 10, 3), ...observe(false, 10, 3)]
		);
		expect(row!.verdict).toBe('no_value');
	});

	it('needs 5 answers on each side', () => {
		const [row] = edgeValidity(
			[{ from: 'a', to: 'b' }],
			[...observe(true, 10, 3), ...observe(false, 4, 4)]
		);
		expect(row).toMatchObject({ unknownFailure: null, verdict: 'insufficient' });
	});
});

describe('inferenceAccuracy', () => {
	it('counts a correct answer for an inferred known skill and a wrong one for a block', () => {
		const rows = inferenceAccuracy([
			{ kind: 'inferred_known', asked: 10, correct: 9 },
			{ kind: 'blocked', asked: 10, correct: 6 },
			{ kind: 'other', asked: 3, correct: 3 }
		]);
		expect(rows.map((r) => [r.kind, r.accuracy, r.verdict])).toEqual([
			['blocked', 0.4, 'weak'],
			['inferred_known', 0.9, 'sound'],
			['other', null, 'insufficient']
		]);
	});
});

describe('recallCalibration', () => {
	it('predicts nothing for a first review', () => {
		expect(predictedAtReview({ stabilityBefore: null, elapsedDays: 3, grade: 3 })).toBeNull();
		expect(predictedAtReview({ stabilityBefore: 10, elapsedDays: 10, grade: 3 })).toBe(
			retrievability(10, 10)
		);
	});

	it('bins the predictions and compares them with the share recalled', () => {
		// Elapsed equal to stability predicts 0.9.
		const reviews = Array.from({ length: 10 }, (_, n) => ({
			stabilityBefore: 5,
			elapsedDays: 5,
			grade: n < 6 ? 3 : 1
		}));
		const result = recallCalibration([
			...reviews,
			{ stabilityBefore: 0, elapsedDays: 1, grade: 3 }
		]);
		expect(result.answers).toBe(10);
		expect(result.bins).toHaveLength(1);
		expect(result.bins[0]).toMatchObject({ low: 90, high: 100, actual: 0.6, verdict: 'off' });
		expect(result.bins[0]!.difference).toBe(-30);
		expect(result.error).toBe(30);
	});

	it('hides bins below the minimum', () => {
		const result = recallCalibration([{ stabilityBefore: 5, elapsedDays: 5, grade: 3 }]);
		expect(result.bins[0]).toMatchObject({ answers: 1, actual: null, verdict: 'insufficient' });
		expect(result.error).toBeNull();
	});
});

describe('bandCalibration', () => {
	const sitting = (percent: number) => ({ low: 50, high: 70, expected: 60, percent });

	it('needs 5 sittings', () => {
		expect(bandCalibration([sitting(60)]).verdict).toBe('insufficient');
		expect(bandCalibration([sitting(60)]).within).toBeNull();
	});

	it('counts results below, within and above the band', () => {
		const result = bandCalibration([
			sitting(40),
			sitting(55),
			sitting(60),
			sitting(65),
			sitting(80)
		]);
		expect(result).toMatchObject({
			sittings: 5,
			below: 0.2,
			within: 0.6,
			above: 0.2,
			meanMiss: 0,
			meanAbsoluteMiss: 10,
			verdict: 'calibrated'
		});
		expect(
			bandCalibration([sitting(10), sitting(20), sitting(30), sitting(60), sitting(90)]).verdict
		).toBe('off');
	});
});
