import { describe, expect, it } from 'vitest';
import { POLICY_V1 } from '../policy';
import { resolveOutcome, type VerdictInput } from '../verdict';
import { seededRandom } from '../random';
import { BULK_MAX, bulkProblem, drawSample, sampleSize } from './bulk';
import { coverageReport, verdictSourceOfPrimitive } from './coverage';
import { correctionVerdicts, suspensionReason, templatesToSuspend, type FlagFact } from './flags';

const rules = POLICY_V1;
const flag = (userId: string, patch: Partial<FlagFact> = {}): FlagFact => ({
	userId,
	kind: 'wrong_answer',
	status: 'open',
	...patch
});

describe('suspension of an item', () => {
	it('needs two different learners', () => {
		expect(suspensionReason([])).toBeNull();
		expect(suspensionReason([flag('a')])).toBeNull();
		expect(suspensionReason([flag('a'), flag('a', { kind: 'ambiguous' })])).toBeNull();
		expect(suspensionReason([flag('a'), flag('b')])).toBe('learners');
	});

	it('does not count dismissed flags', () => {
		expect(suspensionReason([flag('a'), flag('b', { status: 'dismissed' })])).toBeNull();
	});

	it('suspends at one accepted flag', () => {
		expect(suspensionReason([flag('a', { status: 'accepted' })])).toBe('accepted');
	});

	it('suspends for an accepted appeal only when the checker was at fault', () => {
		const appeal = flag('a', { kind: 'verdict_appeal', status: 'accepted' });
		expect(suspensionReason([appeal])).toBeNull();
		expect(suspensionReason([{ ...appeal, checkerAtFault: true }])).toBe('accepted');
	});
});

describe('suspension of a template', () => {
	const counts = (flagged: number[]) =>
		flagged.map((flaggedVariants, index) => ({
			templateId: `t${index}`,
			variants: 10,
			flaggedVariants,
			learners: 2
		}));

	it('picks the template far above the others', () => {
		expect(templatesToSuspend(counts([5, 0, 0, 1]))).toEqual(['t0']);
	});

	it('leaves a course where everything is flagged alike', () => {
		expect(templatesToSuspend(counts([4, 4, 4, 4]))).toEqual([]);
	});

	it('needs a minimum of flagged variants and of share', () => {
		expect(templatesToSuspend(counts([2, 0, 0]))).toEqual([]);
		expect(
			templatesToSuspend([
				{ templateId: 'a', variants: 100, flaggedVariants: 3, learners: 3 },
				{ templateId: 'b', variants: 10, flaggedVariants: 0, learners: 0 }
			])
		).toEqual([]);
	});

	it('needs flags of more than one learner', () => {
		expect(
			templatesToSuspend([
				{ templateId: 'a', variants: 10, flaggedVariants: 5, learners: 1 },
				{ templateId: 'b', variants: 10, flaggedVariants: 0, learners: 0 }
			])
		).toEqual([]);
	});
});

describe('the correction of a verdict', () => {
	const resolved = (verdicts: VerdictInput[]) => resolveOutcome(verdicts, rules);

	it('adds a verdict of the same source and leaves the earlier one', () => {
		const verdicts: VerdictInput[] = [{ source: 'cas', outcome: 'incorrect', score: 0 }];
		const plan = correctionVerdicts(verdicts, 'correct', rules);
		expect(plan).toEqual([{ source: 'cas', outcome: 'correct', score: 1 }]);
		expect(resolved([...verdicts, ...plan]).outcome).toBe('correct');
		expect(resolved([...verdicts, ...plan]).source).toBe('cas');
	});

	it('does nothing when the attempt has the decided outcome already', () => {
		expect(correctionVerdicts([{ source: 'cas', outcome: 'correct' }], 'correct', rules)).toEqual(
			[]
		);
	});

	it('corrects both deterministic verdicts of a conflict', () => {
		const verdicts: VerdictInput[] = [
			{ source: 'cas', outcome: 'correct' },
			{ source: 'tests', outcome: 'incorrect' }
		];
		expect(resolved(verdicts).conflict).toBe(true);
		const plan = correctionVerdicts(verdicts, 'incorrect', rules);
		expect(resolved([...verdicts, ...plan]).outcome).toBe('incorrect');
		expect(resolved([...verdicts, ...plan]).conflict).toBe(false);
	});

	it('falls back to the answer key when nothing conclusive spoke', () => {
		const verdicts: VerdictInput[] = [{ source: 'cas', outcome: 'inconclusive' }];
		const plan = correctionVerdicts(verdicts, 'correct', rules);
		expect(plan.map((v) => v.source)).toEqual(['key']);
		expect(resolved([...verdicts, ...plan]).outcome).toBe('correct');
	});

	it('corrects both sides of ai and self', () => {
		const verdicts: VerdictInput[] = [
			{ source: 'ai', outcome: 'incorrect' },
			{ source: 'self', outcome: 'incorrect' }
		];
		const plan = correctionVerdicts(verdicts, 'correct', rules);
		expect(resolved([...verdicts, ...plan]).outcome).toBe('correct');
	});
});

describe('the sample of a bulk approval', () => {
	const ids = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);

	it('has bounds', () => {
		expect([0, 1, 2, 3, 20, 50, 100, 200].map(sampleSize)).toEqual([0, 1, 2, 3, 3, 5, 10, 12]);
		expect(BULK_MAX).toBeGreaterThan(sampleSize(BULK_MAX));
	});

	it('draws distinct members, repeatably', () => {
		const sample = drawSample(ids(40), seededRandom(7));
		expect(sample).toHaveLength(4);
		expect(new Set(sample).size).toBe(4);
		expect(drawSample(ids(40), seededRandom(7))).toEqual(sample);
	});

	it('is open until the sample is looked at, and failed when one was rejected', () => {
		const members = ids(30);
		const sample = drawSample(members, seededRandom(1));
		const base = { members, sample, reviewed: [] as string[], rejected: [] as string[] };
		expect(bulkProblem(base)).toBe('sample_open');
		expect(bulkProblem({ ...base, reviewed: sample.slice(1) })).toBe('sample_open');
		expect(bulkProblem({ ...base, reviewed: sample })).toBeNull();
		expect(bulkProblem({ ...base, reviewed: sample, rejected: [sample[0]!] })).toBe(
			'sample_failed'
		);
		expect(bulkProblem({ ...base, members: [] })).toBe('empty');
		expect(bulkProblem({ ...base, sample: sample.slice(1), reviewed: sample })).toBe(
			'sample_invalid'
		);
		expect(bulkProblem({ ...base, sample: ['x', ...sample.slice(1)], reviewed: sample })).toBe(
			'sample_invalid'
		);
	});
});

describe('the coverage report', () => {
	const skills = [
		{ id: 'a', name: 'Eigenvalues', examWeight: 0.5 },
		{ id: 'b', name: 'Jordan form', examWeight: 0.3 },
		{ id: 'c', name: 'Norms', examWeight: 0.2 }
	];
	const items = (skillId: string, n: number, source: 'cas' | 'key' = 'cas') =>
		Array.from({ length: n }, () => ({
			skillId,
			templateId: 't',
			status: 'active' as const,
			purpose: 'check' as const,
			source
		}));

	it('counts the weight covered and the variants per source', () => {
		const report = coverageReport(
			skills,
			[
				{ skillId: 'a', status: 'approved' },
				{ skillId: 'b', status: 'approved' },
				{ skillId: 'c', status: 'draft' }
			],
			[...items('a', 6), ...items('b', 2, 'key'), { ...items('a', 1)[0]!, status: 'suspended' }]
		);
		expect(report.coveredShare).toBeCloseTo(0.8);
		expect(report.suppliedShare).toBeCloseTo(0.5);
		expect(report.thresholdReached).toBe(true);
		const [a, b, c] = report.skills;
		expect([a!.variants, a!.supplied, a!.suspended]).toEqual([6, true, 1]);
		expect([b!.variants, b!.supplied, b!.bySource.key]).toEqual([2, false, 2]);
		expect([c!.covered, c!.variants]).toEqual([false, 0]);
		expect(report.bySource).toEqual({ cas: 6, key: 2, tests: 0, ai: 0 });
	});

	it('does not divide by nothing', () => {
		const report = coverageReport([{ id: 'a', name: 'A', examWeight: 0 }], [], []);
		expect(report.coveredShare).toBe(0);
		expect(report.thresholdReached).toBe(false);
	});

	it('names the source from the primitive', () => {
		expect(
			['number', 'choice', 'ordering', 'code_io', 'steps', undefined].map(verdictSourceOfPrimitive)
		).toEqual(['cas', 'key', 'key', 'tests', 'cas', 'cas']);
	});
});
