import { z } from 'zod';

/**
 * The wire format of the Lean service (services/lean) and the rules of the translation
 * protocol of docs/07. The rules that keep a translator from repairing a learner's argument
 * are here as types: a step is a claim with ONE justification out of a fixed list, or a
 * marked gap. There is no third thing a translator can emit.
 */

/** Justifications a claim may carry: automation on the context of the claim. Mirrors CLAIM_TACTICS of the service. */
export const claimTactics = [
	'omega',
	'decide',
	'tauto',
	'positivity',
	'rfl',
	'trivial',
	'ring',
	'field_simp',
	'aesop',
	'simp',
	'simp_all',
	'norm_num',
	'linarith',
	'nlinarith',
	'exact',
	'apply'
] as const;
export type ClaimTactic = (typeof claimTactics)[number];

/** Tactics that take a list of facts; `exact` and `apply` take exactly one; the rest none. */
export const tacticFacts: Record<ClaimTactic, 'none' | 'list' | 'one'> = {
	omega: 'none',
	decide: 'none',
	tauto: 'none',
	positivity: 'none',
	rfl: 'none',
	trivial: 'none',
	ring: 'none',
	field_simp: 'none',
	aesop: 'none',
	simp: 'list',
	simp_all: 'list',
	norm_num: 'list',
	linarith: 'list',
	nlinarith: 'list',
	exact: 'one',
	apply: 'one'
};

/** Automation that may refute a claim. Mirrors REFUTE_TACTICS of the service. */
export const refuteTactics = [
	'omega',
	'decide',
	'simp',
	'norm_num',
	'linarith',
	'nlinarith',
	'positivity',
	'plausible'
] as const;

export const statementSchema = z.object({
	imports: z.array(z.string()).min(1).max(12),
	opens: z.array(z.string()).max(12).default([]),
	source: z.string().min(1)
});
export type LeanStatement = z.infer<typeof statementSchema>;

export const claimSchema = z.object({
	claim: z.string().min(1),
	tactic: z.enum(claimTactics).nullable(),
	facts: z.array(z.string()).default([])
});
export type LeanClaim = z.infer<typeof claimSchema>;

export const engineSchema = z.object({
	lean: z.string(),
	mathlib: z.string(),
	kernel: z.enum(['lean', 'fake']),
	isolation: z.string()
});
export type LeanEngine = z.infer<typeof engineSchema>;

const messageSchema = z.object({
	severity: z.string(),
	line: z.number(),
	column: z.number(),
	end_line: z.number(),
	text: z.string()
});

const envelope = {
	status: z.enum(['done', 'timeout', 'output_limit', 'crashed', 'incomplete']),
	finished: z.boolean(),
	elapsed_ms: z.number(),
	engine: engineSchema,
	global: z.array(messageSchema)
};

export const elaborateResultSchema = z.object({
	...envelope,
	ok: z.boolean(),
	messages: z.array(messageSchema),
	name: z.string()
});
export type ElaborateResult = z.infer<typeof elaborateResultSchema>;

export const proveResultSchema = z.object({
	...envelope,
	accepted: z.boolean(),
	reason: z.string(),
	axioms: z.array(z.string()),
	detail: z.string().optional(),
	messages: z.array(messageSchema).optional(),
	name: z.string().optional(),
	index: z.number().optional()
});
export type ProveResult = z.infer<typeof proveResultSchema>;

export const stepStatuses = [
	'closed',
	'failed',
	'elab_error',
	'gap',
	'refuted',
	'not_refuted',
	'unknown'
] as const;
export type ServiceStepStatus = (typeof stepStatuses)[number];

export const claimsResultSchema = z.object({
	...envelope,
	steps: z.array(
		z.object({
			index: z.number().int(),
			status: z.enum(stepStatuses),
			messages: z.array(messageSchema)
		})
	)
});
export type ClaimsResult = z.infer<typeof claimsResultSchema>;

export const probeResultSchema = z.object({
	...envelope,
	probes: z.array(
		z.object({
			kind: z.enum(['trivial', 'contradiction']),
			tactic: z.string(),
			closed: z.boolean().nullable(),
			messages: z.array(messageSchema)
		})
	)
});
export type ProbeResult = z.infer<typeof probeResultSchema>;

export const healthSchema = z.object({
	status: z.literal('ok'),
	isolation: z.string(),
	kernel: z.enum(['lean', 'fake'])
});
export type LeanHealth = z.infer<typeof healthSchema>;

export const errorBodySchema = z.object({
	error: z.object({
		code: z.string(),
		message: z.string(),
		findings: z
			.array(z.object({ code: z.string(), detail: z.string(), line: z.number() }))
			.optional()
	})
});
