import { createHash } from 'node:crypto';
import { z } from 'zod';
import { checkProof, PROTOCOL_VERSION, type AttemptDeps, type LeanOutcome } from './attempt';
import { claimTactics, refuteTactics, statementSchema } from './protocol';

/**
 * The golden set and the gate of docs/07: attempts written by people for approved
 * statements, with the label the person gave. Running the pipeline over them gives the
 * false-pass rate on flawed proofs and the false-fail rate on correct ones. Lean verdicts
 * count in the resolution rules only when the latest run for the CURRENT fingerprint passes
 * the gate; everything else, including no run at all and a fake kernel, leaves them as `ai`.
 */

export const goldenLabels = [
	'correct',
	'correct_unusual',
	'false_step',
	'gap',
	'wrong_conclusion'
] as const;
export type GoldenLabel = (typeof goldenLabels)[number];
export const flawedLabels: readonly GoldenLabel[] = ['false_step', 'gap', 'wrong_conclusion'];
export const correctLabels: readonly GoldenLabel[] = ['correct', 'correct_unusual'];

export const goldenSetSchema = z.object({
	schema_version: z.literal(1),
	statements: z.array(z.object({ id: z.string().min(1), statement: statementSchema })).min(1),
	cases: z.array(
		z.object({
			id: z.string().min(1),
			statementId: z.string().min(1),
			answer: z.string().min(1),
			label: z.enum(goldenLabels),
			/** For `false_step`: the first false step as a person counts it. */
			firstFalseStep: z.number().int().min(1).optional(),
			author: z.string().optional()
		})
	)
});
export type GoldenSet = z.infer<typeof goldenSetSchema>;

/** What a run was made with. A change of any part makes an earlier run void. */
export interface Fingerprint {
	protocol: number;
	lean: string;
	mathlib: string;
	tactics: string;
	formaliserModel: string;
	validatorModel: string;
	prompts: Record<string, number>;
}

export function tacticSetHash(): string {
	return createHash('sha256')
		.update(JSON.stringify([claimTactics, refuteTactics]))
		.digest('hex')
		.slice(0, 12);
}

export function fingerprintKey(fingerprint: Fingerprint): string {
	const sorted = Object.fromEntries(
		Object.entries(fingerprint.prompts).sort(([a], [b]) => a.localeCompare(b))
	);
	return createHash('sha256')
		.update(JSON.stringify({ ...fingerprint, prompts: sorted }))
		.digest('hex')
		.slice(0, 24);
}

export interface CaseResult {
	id: string;
	label: GoldenLabel;
	outcome: LeanOutcome;
	reason: string;
	firstErrorStep: number | null;
}

export interface GoldenReport {
	kernel: 'lean' | 'fake' | 'unknown';
	total: number;
	byLabel: Record<GoldenLabel, number>;
	flawed: number;
	correct: number;
	/** Flawed proofs that the pipeline called correct. */
	falsePasses: number;
	/** Correct proofs that the pipeline called incorrect. */
	falseFails: number;
	/** Correct proofs that ended inconclusive or partial: not wrong, not decided. */
	undecidedCorrect: number;
	/** A flawed proof is `incorrect` at the first false step a person counted. */
	falseStepLocated: { checked: number; right: number };
	falsePassRate: number | null;
	falsePassUpper95: number | null;
	falseFailRate: number | null;
	decidedShare: number | null;
	cases: CaseResult[];
}

/** Upper end of the 95 percent Wilson interval for `k` of `n`. */
export function wilsonUpper(k: number, n: number): number | null {
	if (n === 0) return null;
	const z = 1.96;
	const p = k / n;
	const denominator = 1 + (z * z) / n;
	const centre = p + (z * z) / (2 * n);
	const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
	return Math.min(1, (centre + margin) / denominator);
}

export function summarize(
	labelled: { id: string; label: GoldenLabel; firstFalseStep?: number }[],
	results: { outcome: LeanOutcome; reason: string; firstErrorStep: number | null }[],
	kernel: GoldenReport['kernel']
): GoldenReport {
	const byLabel = Object.fromEntries(goldenLabels.map((label) => [label, 0])) as Record<
		GoldenLabel,
		number
	>;
	const cases: CaseResult[] = [];
	let falsePasses = 0;
	let falseFails = 0;
	let undecidedCorrect = 0;
	let located = { checked: 0, right: 0 };
	let flawed = 0;
	let correct = 0;
	let decided = 0;
	for (const [position, item] of labelled.entries()) {
		const result = results[position];
		if (!result) throw new Error('Every case needs a result');
		byLabel[item.label] += 1;
		cases.push({
			id: item.id,
			label: item.label,
			outcome: result.outcome,
			reason: result.reason,
			firstErrorStep: result.firstErrorStep
		});
		if (result.outcome !== 'inconclusive') decided += 1;
		if (flawedLabels.includes(item.label)) {
			flawed += 1;
			if (result.outcome === 'correct') falsePasses += 1;
			if (
				item.label === 'false_step' &&
				item.firstFalseStep !== undefined &&
				result.outcome === 'incorrect'
			) {
				located = {
					checked: located.checked + 1,
					right: located.right + (result.firstErrorStep === item.firstFalseStep ? 1 : 0)
				};
			}
		} else {
			correct += 1;
			if (result.outcome === 'incorrect') falseFails += 1;
			else if (result.outcome !== 'correct') undecidedCorrect += 1;
		}
	}
	return {
		kernel,
		total: labelled.length,
		byLabel,
		flawed,
		correct,
		falsePasses,
		falseFails,
		undecidedCorrect,
		falseStepLocated: located,
		falsePassRate: flawed === 0 ? null : falsePasses / flawed,
		falsePassUpper95: wilsonUpper(falsePasses, flawed),
		falseFailRate: correct === 0 ? null : falseFails / correct,
		decidedShare: labelled.length === 0 ? null : decided / labelled.length,
		cases
	};
}

/** Runs the pipeline over every case. A case whose run throws is `inconclusive`, never dropped. */
export async function runGolden(
	deps: AttemptDeps,
	set: GoldenSet,
	kernel: GoldenReport['kernel'],
	options: { onCase?: (id: string, outcome: LeanOutcome) => void } = {}
): Promise<GoldenReport> {
	const statements = new Map(set.statements.map((s) => [s.id, s.statement]));
	const results = [];
	for (const item of set.cases) {
		const statement = statements.get(item.statementId);
		if (!statement)
			throw new Error(`Case ${item.id} names the unknown statement ${item.statementId}`);
		let result;
		try {
			result = await checkProof(deps, { statement, answer: item.answer });
		} catch (error) {
			result = {
				outcome: 'inconclusive' as const,
				reason: `error_${error instanceof Error ? error.name : 'unknown'}`,
				firstErrorStep: null
			};
		}
		options.onCase?.(item.id, result.outcome);
		results.push(result);
	}
	return summarize(set.cases, results, kernel);
}

export interface GateRequirements {
	minimumCases: number;
	maximumFalsePassRate: number;
}
/** docs/07: sixty attempts, false-pass rate on the flawed ones at most 2 percent. */
export const defaultGateRequirements: GateRequirements = {
	minimumCases: 60,
	maximumFalsePassRate: 0.02
};

export interface GateDecision {
	passes: boolean;
	/** Stable words for what is missing; empty when the gate passes. */
	reasons: string[];
}

export function decideGate(
	report: GoldenReport | null,
	requirements: GateRequirements = defaultGateRequirements
): GateDecision {
	if (!report) return { passes: false, reasons: ['no_run'] };
	const reasons: string[] = [];
	if (report.kernel !== 'lean') reasons.push('kernel_is_not_lean');
	if (report.total < requirements.minimumCases) reasons.push('too_few_cases');
	for (const label of goldenLabels)
		if (report.byLabel[label] === 0) reasons.push(`missing_label_${label}`);
	if (report.flawed === 0 || report.falsePassRate === null) reasons.push('no_flawed_proofs');
	else if (report.falsePassRate > requirements.maximumFalsePassRate)
		reasons.push('false_pass_rate_too_high');
	return { passes: reasons.length === 0, reasons };
}

/**
 * Whether Lean verdicts count: the run is the latest one for the fingerprint in use, and it
 * passes. A run made with another model, prompt version, tactic set or Mathlib revision says
 * nothing about this one.
 */
export function gateOpen(
	latest: { fingerprintKey: string; report: GoldenReport } | null,
	current: Fingerprint,
	requirements?: GateRequirements
): GateDecision {
	if (!latest) return { passes: false, reasons: ['no_run'] };
	if (latest.fingerprintKey !== fingerprintKey(current))
		return { passes: false, reasons: ['fingerprint_changed'] };
	return decideGate(latest.report, requirements);
}

export const currentProtocol = PROTOCOL_VERSION;
