import { describe, expect, it } from 'vitest';
import { checkProof } from './attempt';
import {
	decideGate,
	fingerprintKey,
	gateOpen,
	goldenSetSchema,
	runGolden,
	summarize,
	tacticSetHash,
	wilsonUpper,
	type Fingerprint,
	type GoldenLabel,
	type GoldenReport
} from './golden';
import { fakeLean, scriptedModels, statement } from './testing';

const outcomes = (
	labels: GoldenLabel[],
	make: (label: GoldenLabel, i: number) => 'correct' | 'incorrect' | 'partial' | 'inconclusive'
) =>
	summarize(
		labels.map((label, i) => ({ id: `c${i}`, label })),
		labels.map((label, i) => ({ outcome: make(label, i), reason: 'x', firstErrorStep: null })),
		'lean'
	);

const mix = (): GoldenLabel[] => [
	...Array<GoldenLabel>(20).fill('correct'),
	...Array<GoldenLabel>(5).fill('correct_unusual'),
	...Array<GoldenLabel>(15).fill('false_step'),
	...Array<GoldenLabel>(10).fill('gap'),
	...Array<GoldenLabel>(10).fill('wrong_conclusion')
];

describe('summarize', () => {
	it('counts false passes on flawed proofs and false fails on correct ones', () => {
		const labels = mix();
		const report = outcomes(labels, (label, i) => {
			if (label === 'false_step') return i === 25 ? 'correct' : 'incorrect';
			if (label === 'gap') return 'partial';
			if (label === 'wrong_conclusion') return 'inconclusive';
			return i === 0 ? 'incorrect' : i === 1 ? 'inconclusive' : 'correct';
		});
		expect(report).toMatchObject({
			total: 60,
			flawed: 35,
			correct: 25,
			falsePasses: 1,
			falseFails: 1,
			undecidedCorrect: 1
		});
		expect(report.falsePassRate).toBeCloseTo(1 / 35);
		expect(report.falseFailRate).toBeCloseTo(1 / 25);
	});

	it('checks that the first false step is where a person put it', () => {
		const report = summarize(
			[
				{ id: 'a', label: 'false_step', firstFalseStep: 2 },
				{ id: 'b', label: 'false_step', firstFalseStep: 1 }
			],
			[
				{ outcome: 'incorrect', reason: '', firstErrorStep: 2 },
				{ outcome: 'incorrect', reason: '', firstErrorStep: 3 }
			],
			'lean'
		);
		expect(report.falseStepLocated).toEqual({ checked: 2, right: 1 });
	});
});

describe('wilsonUpper', () => {
	it('is above the observed rate and shrinks with more cases', () => {
		expect(wilsonUpper(0, 35)).toBeGreaterThan(0.05);
		expect(wilsonUpper(0, 350)).toBeLessThan(wilsonUpper(0, 35) as number);
		expect(wilsonUpper(0, 0)).toBeNull();
	});
});

describe('decideGate', () => {
	const perfect = () =>
		outcomes(mix(), (label) =>
			label === 'correct' || label === 'correct_unusual' ? 'correct' : 'incorrect'
		);
	it('passes with sixty mixed cases and no false pass', () => {
		expect(decideGate(perfect())).toEqual({ passes: true, reasons: [] });
	});
	it('does not pass without a run', () => {
		expect(decideGate(null)).toEqual({ passes: false, reasons: ['no_run'] });
	});
	it('does not pass on a fake kernel, whatever it measured', () => {
		expect(decideGate({ ...perfect(), kernel: 'fake' }).reasons).toContain('kernel_is_not_lean');
	});
	it('does not pass with fewer than sixty cases or a missing kind', () => {
		const few = outcomes(mix().slice(0, 40), () => 'correct');
		expect(decideGate(few).reasons).toEqual(
			expect.arrayContaining(['too_few_cases', 'missing_label_wrong_conclusion'])
		);
	});
	it('does not pass above two percent false passes, and passes at exactly the bound', () => {
		const many = (falsePasses: number, flawedTotal: number): GoldenReport => ({
			...perfect(),
			flawed: flawedTotal,
			falsePasses,
			falsePassRate: falsePasses / flawedTotal
		});
		expect(decideGate(many(1, 40)).reasons).toContain('false_pass_rate_too_high');
		expect(decideGate(many(1, 50)).passes).toBe(true);
	});
});

describe('the gate follows the fingerprint', () => {
	const fingerprint: Fingerprint = {
		protocol: 1,
		lean: '4.36.0',
		mathlib: 'abc',
		tactics: tacticSetHash(),
		formaliserModel: 'm1',
		validatorModel: 'm2',
		prompts: { 'lean.translate': 1, 'lean.split': 1 }
	};
	const report = outcomes(mix(), (label) =>
		label.startsWith('correct') ? 'correct' : 'incorrect'
	);
	const latest = { fingerprintKey: fingerprintKey(fingerprint), report };

	it('opens for the run of the same fingerprint, whatever the order of the prompts', () => {
		expect(
			gateOpen(latest, { ...fingerprint, prompts: { 'lean.split': 1, 'lean.translate': 1 } }).passes
		).toBe(true);
	});
	it.each([
		['the formaliser model', { formaliserModel: 'm3' }],
		['the validator model', { validatorModel: 'm3' }],
		['a prompt version', { prompts: { 'lean.translate': 2, 'lean.split': 1 } }],
		['the tactic set', { tactics: 'other' }],
		['the Mathlib revision', { mathlib: 'def' }],
		['the toolchain', { lean: '4.37.0' }]
	])('closes when %s changes', (_name, change) => {
		expect(gateOpen(latest, { ...fingerprint, ...change })).toEqual({
			passes: false,
			reasons: ['fingerprint_changed']
		});
	});
	it('is closed with no run', () => {
		expect(gateOpen(null, fingerprint).passes).toBe(false);
	});
});

describe('runGolden', () => {
	it('runs every case through the pipeline and keeps a case whose run failed', async () => {
		const answer = 'Aus h folgt 2x=6. Also x=3.';
		const models = scriptedModels({
			quotes: ['Aus h folgt 2x=6.', 'Also x=3.'],
			translate: () => ({})
		});
		const set = goldenSetSchema.parse({
			schema_version: 1,
			statements: [{ id: 's', statement }],
			cases: [
				{ id: 'ok', statementId: 's', answer, label: 'correct' },
				{ id: 'unreachable', statementId: 's', answer, label: 'false_step' }
			]
		});
		const lean = fakeLean();
		let first = true;
		const original = lean.claims.bind(lean);
		lean.claims = async (...args) => {
			if (!first) throw new Error('boom');
			first = false;
			return original(...args);
		};
		const report = await runGolden({ lean, models }, set, 'lean');
		expect(report.cases.map((c) => c.outcome)).toEqual(['correct', 'inconclusive']);
		expect(report.cases[1]?.reason).toBe('error_Error');
		expect(checkProof).toBeTypeOf('function');
	});

	it('refuses a case that names an unknown statement', async () => {
		const set = goldenSetSchema.parse({
			schema_version: 1,
			statements: [{ id: 's', statement }],
			cases: [{ id: 'x', statementId: 'nope', answer: 'a', label: 'correct' }]
		});
		await expect(
			runGolden(
				{ lean: fakeLean(), models: scriptedModels({ quotes: [], translate: () => ({}) }) },
				set,
				'lean'
			)
		).rejects.toThrow('unknown statement');
	});
});
