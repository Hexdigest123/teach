import type { AnswerType, CheckerSpec, Json, VersionedJson } from '../index';

/**
 * The validation gates of docs/06. G1 schema, G2 execution, G3 origin, G4 acceptance and G5
 * rejection are hard; G6 blind solve, G7 text and G8 duplicates are warnings.
 *
 * Everything that talks to a service is behind a port, so that the logic is tested with fakes
 * and the web app binds the real clients.
 */

export const gateIds = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8'] as const;
export type GateId = (typeof gateIds)[number];

/**
 * `passed` and `failed` are about the template. `skipped` means an earlier gate failed, so this
 * one had nothing sound to look at. `error` means a service did not answer: the template is
 * neither good nor bad, and the gates have to be run again. `warning` is what a soft gate (G6 to
 * G8) says when it found something: the template stays valid but leaves bulk approval.
 */
export type GateStatus = 'passed' | 'failed' | 'skipped' | 'error' | 'warning';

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
	/**
	 * Only G3 failed: the lecturer's answer comes from a model, so a person has to look at both
	 * values before the template is given up (docs/06).
	 */
	manual_review?: boolean;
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

/** What the validator model is asked by G6 and G7. Absent where no model is configured. */
export interface GateModels {
	/**
	 * Solves a rendered task without seeing the solution. `answer` is the answer in the form of the
	 * checker's answer primitive (MathJSON), or null when the model gave none. Throws
	 * `GateInfrastructureError` when the model cannot be asked.
	 */
	blindSolve(task: {
		promptMd: string;
		answerType: AnswerType;
		primitive: string;
		/** The options, pieces or gaps of a choice, ordering or gap item, which the task text does not hold. */
		options?: { id: string; text: string }[];
	}): Promise<{ answer: Json | null }>;
	/** Reads a rendered task for the faults G7 looks for. */
	reviewText(task: {
		promptMd: string;
		/** As for `blindSolve`: without them, a choice reads as a question with nothing to choose from. */
		options?: { id: string; text: string }[];
		answerText: string;
		language: string;
		skillName?: string;
	}): Promise<TextReview>;
}

export interface TextReview {
	revealsAnswer: boolean;
	ambiguous: boolean;
	otherNotation: boolean;
	missingReference: boolean;
	notes: string;
}

export interface GatePorts {
	verifier: GateVerifier;
	runner: GateRunner;
	schemas: GateSchemas;
	/** G6 and G7 use it; without it they are skipped. */
	models?: GateModels;
}

/**
 * What the lecturer's own solution says, read from the course material by a model as Python: the
 * source of `def origin()`, which returns `{"params": {...}, "answer": ...}` with the concrete
 * parameters of the source task and the lecturer's answer.
 */
export interface OriginExtract {
	code: string;
	/** The lecturer's solution as written, for the person who looks at a mismatch. */
	solutionText?: string;
}

/** Another template of the skill, for G8. */
export interface DuplicateCandidate {
	id: string;
	answerType: AnswerType;
	promptTemplateMd: string;
	solverCode: string | null;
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
