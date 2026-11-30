import type { AnswerType, CheckerSpec, Json, VersionedJson } from '../index';

/**
 * The validation gates of docs/06 that run in M2: G1 schema, G2 execution, G4 acceptance and
 * G5 rejection. G3 (origin), G6 (blind solve), G7 (text) and G8 (duplicates) come with M5.
 *
 * Everything that talks to a service is behind a port, so that the logic is tested with fakes
 * and the web app binds the real clients.
 */

export const gateIds = ['G1', 'G2', 'G4', 'G5'] as const;
export type GateId = (typeof gateIds)[number];

/**
 * `passed` and `failed` are about the template. `skipped` means an earlier gate failed, so this
 * one had nothing sound to look at. `error` means a service did not answer: the template is
 * neither good nor bad, and the gates have to be run again.
 */
export type GateStatus = 'passed' | 'failed' | 'skipped' | 'error';

/** What a gate reports about one input: which gate failed on which input, and why. */
export interface GateFailure {
	code: string;
	message: string;
	/** The seed that produced the input. */
	seed?: number;
	/** Whatever the author needs to see: error text, the two values that differ, the output. */
	evidence?: Json;
	/** The input and the answers a checker got wrong. */
	counterexample?: Counterexample;
}

export interface Counterexample {
	label: string;
	seed: number;
	params: Json;
	/** What the solver computed. */
	correct: Json;
	/** What was put to the checker. */
	tried: Json;
	verdict: string;
}

export interface GateResult {
	id: GateId;
	status: GateStatus;
	duration_ms: number;
	failures: GateFailure[];
	/** Counts and notes that go into the report: how many sets were run, how many forms tried. */
	stats: Record<string, number | string | boolean | number[]>;
}

export type ReportOutcome = 'passed' | 'failed' | 'error';

export interface ValidationReport extends VersionedJson {
	schema_version: 1;
	ran_at: string;
	overall: ReportOutcome;
	/** The runner's isolation, so that a report made on a weak sandbox says so. */
	isolation: string | null;
	/** The verifier's engine version. */
	engine: string | null;
	/** Identifies the content of the template the gates ran on. */
	fingerprint: string;
	gates: GateResult[];
	/** A few of the sampled parameter sets with the answer the solver computed, to look at. */
	samples: ReportSample[];
}

export interface ReportSample {
	seed: number;
	params: Json;
	answer: Json;
}

/** The parts of a template that the gates read. */
export interface GateTemplate {
	answerType: AnswerType;
	promptTemplateMd: string;
	paramSchema: VersionedJson | null;
	generatorCode: string | null;
	solverCode: string | null;
	checkerSpec: CheckerSpec | null;
	distractors: VersionedJson | null;
	expectedSeconds: number;
}

export interface Distractor {
	misconception: string;
	solver: string;
}

/** What the verifier says of one answer. */
export interface CheckOutcome {
	verdict: 'correct' | 'incorrect' | 'inconclusive';
	reason: string | null;
	message: string | null;
}

export interface GateVerifier {
	check(spec: CheckerSpec, answer: Json): Promise<CheckOutcome>;
	/** The engine version, when the service says it. */
	engine?: string;
}

export type CaseCall =
	| { ok: true; value: string; stdout: string }
	| { ok: false; error: { type: string; message: string }; stdout: string };

export interface CaseBatch {
	/** `ok`, or why the execution stopped early (`timeout`, `killed`, `crashed`, ...). */
	status: string;
	/** The code does not load. */
	loadError?: { type: string; message: string };
	/** One entry per seed, in order. A run that stopped early has fewer. */
	results: CaseCall[];
	isolation: string | null;
}

export interface CaseLimits {
	/** For the whole execution. */
	wallSeconds: number;
	/** For one call. */
	callSeconds: number;
}

/** Runs `entry(seed)` for each seed in one fresh sandboxed process. The value is a JSON text. */
export interface GateRunner {
	runCases(
		code: string,
		entry: string,
		seeds: readonly number[],
		limits: CaseLimits
	): Promise<CaseBatch>;
}

export type SchemaIssues = { ok: true } | { ok: false; issues: string[] };

/** The schemas of `@teach/verify`, which this package does not depend on. */
export interface GateSchemas {
	parseChecker(spec: unknown): SchemaIssues;
	/** The answer primitive of a checker specification: `set_equal` takes `number_set`. */
	answerPrimitive(spec: CheckerSpec): string;
	parseAnswer(primitive: string, answer: unknown): SchemaIssues;
}

export interface GatePorts {
	verifier: GateVerifier;
	runner: GateRunner;
	schemas: GateSchemas;
}

/** A service did not answer. The gate that was running ends as `error`, not as `failed`. */
export class GateInfrastructureError extends Error {
	override readonly name = 'GateInfrastructureError';
}

/** One run of the generator and the solver, as the prelude returns it. */
export interface CaseOutput {
	params: Json;
	answer: Json;
	distractors: { misconception: string; answer?: Json; error?: string }[];
}

/** A parameter set that passed G2 and is used by G4 and G5. */
export interface Sample {
	seed: number;
	output: CaseOutput;
	/** The checker specification with this set's answer and parameters filled in. */
	spec: CheckerSpec;
}
