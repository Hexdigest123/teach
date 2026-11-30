import { z } from 'zod';

/**
 * Where a verdict comes from. `cas` is the checker library on sympy and numpy, `key` an exact
 * comparison with a stored key, `tests` the comparison of learner code output with reference
 * outputs. The other sources of docs/07 are produced elsewhere.
 */
export const verdictSources = ['cas', 'key', 'tests'] as const;
export type VerdictSource = (typeof verdictSources)[number];

export const verdictValues = ['correct', 'incorrect', 'inconclusive'] as const;
export type VerdictValue = (typeof verdictValues)[number];

/**
 * Why a verdict is inconclusive, or why a wrong answer is wrong in a way worth saying
 * (`form`: the value is right and the required form is not).
 */
export const inconclusiveReasons = [
	'undecided',
	'invalid_answer',
	'timeout',
	'busy',
	'resource_limit',
	'internal_error'
] as const;
export type InconclusiveReason = (typeof inconclusiveReasons)[number];

export const checkResultSchema = z.object({
	verdict: z.enum(verdictValues),
	/** 1 when correct, 0 when incorrect, between for partial credit. Never above 0 for inconclusive. */
	score: z.number().min(0).max(1),
	reason: z.string().nullable(),
	/** English, for logs and for authors. The interface translates from `reason`. */
	message: z.string().nullable(),
	/** Primitive specific: `method`, `wrong_entries`, `steps`, `first_wrong_step`, `cases`, `gaps`. Never the key. */
	details: z.record(z.string(), z.unknown()),
	primitive: z.string(),
	source: z.enum(verdictSources),
	/** The engine version, stored with every verdict. */
	engine: z.string(),
	elapsed_ms: z.number()
});

export type CheckResult = z.infer<typeof checkResultSchema>;

/** An inconclusive result is never a pass. */
export function isCorrect(result: Pick<CheckResult, 'verdict'>): boolean {
	return result.verdict === 'correct';
}

export const healthSchema = z.object({
	status: z.literal('ok'),
	engine: z.string(),
	workers: z.object({ size: z.number(), idle: z.number(), restarts: z.number() })
});
export type VerifierHealth = z.infer<typeof healthSchema>;

export const primitivesSchema = z.object({
	engine: z.string(),
	primitives: z.record(z.string(), z.enum(verdictSources))
});
