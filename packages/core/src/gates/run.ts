import type { CheckerSpec, Json } from '../index';
import { equivalentForms, perturbations, type Variant } from './forms';
import { buildProgram, CASE_ENTRY } from './prelude';
import { ResolveError, resolveChecker } from './resolve';
import { checkSchema, declaredParams, readDistractors, type ParamType } from './schema';
import {
	GateInfrastructureError,
	type CaseOutput,
	type Counterexample,
	type GateFailure,
	type GateId,
	type GatePorts,
	type GateResult,
	type GateTemplate,
	type ReportSample,
	type Sample,
	type ValidationReport
} from './types';

/** The seeds of the sampled parameter sets (G2 runs 20) and how many of them G4 and G5 look at. */
export const G2_SEEDS = Array.from({ length: 20 }, (_, index) => 101 + index * 7);
export const G4_SAMPLES = 5;
export const G5_SAMPLES = 8;
const REPORT_SAMPLES = 3;
/** A distractor that the checker accepts on more than this share of the sets is not a distractor. */
export const DEGENERATE_SHARE = 0.25;
const CONCURRENCY = 4;
const LIMITS = { wallSeconds: 30, callSeconds: 5 };

/** Reasons that mean the service failed, not that the answer is wrong. */
const infrastructureReasons = new Set(['timeout', 'busy', 'internal_error']);

async function mapLimit<T, R>(
	items: readonly T[],
	size: number,
	fn: (item: T) => Promise<R>
): Promise<R[]> {
	const out = new Array<R>(items.length);
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const index = next++;
			out[index] = await fn(items[index]!);
		}
	};
	await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
	return out;
}

function finish(id: GateId, failures: GateFailure[], stats: GateResult['stats']): GateResult {
	return {
		id,
		status: failures.length === 0 ? 'passed' : 'failed',
		duration_ms: 0,
		failures,
		stats
	};
}

function skipped(id: GateId, reason: string): GateResult {
	return { id, status: 'skipped', duration_ms: 0, failures: [], stats: { reason } };
}

function errored(id: GateId, error: unknown): GateResult {
	const message = error instanceof Error ? error.message : String(error);
	return {
		id,
		status: 'error',
		duration_ms: 0,
		failures: [{ code: 'service_unavailable', message }],
		stats: {}
	};
}

const stable = (value: unknown): string => JSON.stringify(sortKeys(value));
function sortKeys(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (typeof value === 'object' && value !== null)
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>)
				.sort(([a], [b]) => (a < b ? -1 : 1))
				.map(([key, entry]) => [key, sortKeys(entry)])
		);
	return value;
}

function typeProblem(type: ParamType, value: Json): string | null {
	switch (type) {
		case 'integer':
			return Number.isInteger(value) ||
				(typeof value === 'object' && value !== null && 'num' in value)
				? null
				: 'an integer';
		case 'number':
			return typeof value === 'number' ||
				Array.isArray(value) ||
				(typeof value === 'object' && value !== null)
				? null
				: 'a number';
		case 'string':
			return typeof value === 'string' ? null : 'text';
		case 'boolean':
			return typeof value === 'boolean' ? null : 'true or false';
		case 'matrix':
		case 'vector':
			return Array.isArray(value) && value[0] === 'List' ? null : 'a matrix or a vector';
		case 'list':
		case 'set':
			return Array.isArray(value) ? null : 'a list';
		default:
			return null;
	}
}

interface Prepared {
	template: GateTemplate;
	spec: CheckerSpec;
	generator: string;
	solver: string;
}

/** G2: the generator and the solver run in the runner, within limits, on 20 sets and give the same twice. */
async function runExecution(
	prepared: Prepared,
	ports: GatePorts
): Promise<{ result: GateResult; samples: Sample[]; isolation: string | null }> {
	const distractors = readDistractors(prepared.template.distractors) ?? [];
	const program = buildProgram({
		generator: prepared.generator,
		solver: prepared.solver,
		distractors
	});
	const seeds = [...G2_SEEDS, ...G2_SEEDS];
	let batch;
	try {
		batch = await ports.runner.runCases(program, CASE_ENTRY, seeds, LIMITS);
	} catch (error) {
		return { result: errored('G2', error), samples: [], isolation: null };
	}
	const failures: GateFailure[] = [];
	const samples: Sample[] = [];
	const declared = declaredParams(prepared.template.paramSchema) ?? {};
	const primitive = ports.schemas.answerPrimitive(prepared.spec);

	if (batch.loadError) {
		failures.push({
			code: 'load_error',
			message: 'The code does not load.',
			evidence: { type: batch.loadError.type, message: batch.loadError.message }
		});
	} else {
		if (batch.status !== 'ok')
			failures.push({
				code: batch.status,
				message: `The execution stopped before it finished (${batch.status}).`,
				evidence: { calls_finished: batch.results.length, calls: seeds.length }
			});
		const count = G2_SEEDS.length;
		G2_SEEDS.forEach((seed, index) => {
			const first = batch.results[index];
			const second = batch.results[index + count];
			if (first === undefined) return;
			if (!first.ok) {
				failures.push({
					code: 'run_error',
					message: 'The generator or the solver raised an error.',
					seed,
					evidence: { type: first.error.type, message: first.error.message, stdout: first.stdout }
				});
				return;
			}
			let output: CaseOutput;
			try {
				output = JSON.parse(first.value) as CaseOutput;
			} catch {
				failures.push({ code: 'bad_output', message: 'The result is not readable.', seed });
				return;
			}
			const params = output.params as Record<string, Json>;
			const missing = Object.keys(declared).filter((name) => !(name in params));
			const extra = Object.keys(params).filter((name) => !(name in declared));
			if (missing.length > 0 || extra.length > 0) {
				failures.push({
					code: 'params_mismatch',
					message: 'The generator does not return the declared parameters.',
					seed,
					evidence: { missing, undeclared: extra }
				});
				return;
			}
			const wrong = Object.entries(declared)
				.map(([name, type]) => [name, typeProblem(type, params[name] as Json)] as const)
				.filter(([, problem]) => problem !== null);
			if (wrong.length > 0) {
				failures.push({
					code: 'param_type',
					message: 'A parameter does not have its declared type.',
					seed,
					evidence: Object.fromEntries(
						wrong.map(([name, problem]) => [name, `expected ${problem}`])
					)
				});
				return;
			}
			const shape = ports.schemas.parseAnswer(primitive, output.answer);
			if (!shape.ok) {
				failures.push({
					code: 'answer_shape',
					message: `The solver's answer is not a valid ${primitive} answer.`,
					seed,
					evidence: { answer: output.answer, issues: shape.issues }
				});
				return;
			}
			let spec: CheckerSpec;
			try {
				spec = resolveChecker(prepared.spec, output.params, output.answer);
			} catch (error) {
				failures.push({
					code: 'checker_unresolved',
					message:
						error instanceof ResolveError ? error.message : 'The checker cannot be resolved.',
					seed
				});
				return;
			}
			const resolved = ports.schemas.parseChecker(spec);
			if (!resolved.ok) {
				failures.push({
					code: 'checker_invalid_resolved',
					message: 'The checker specification is not valid once the answer is filled in.',
					seed,
					evidence: { issues: resolved.issues }
				});
				return;
			}
			const bad = output.distractors.filter((d) => d.error !== undefined);
			if (bad.length > 0) {
				failures.push({
					code: 'distractor_error',
					message: 'A wrong-answer example raised an error.',
					seed,
					evidence: bad.map((d) => ({ misconception: d.misconception, error: d.error ?? '' }))
				});
				return;
			}
			if (second === undefined || !second.ok || second.value !== first.value) {
				failures.push({
					code: 'not_deterministic',
					message: 'The same seed gave a different result the second time.',
					seed,
					evidence: {
						first: output.answer,
						second: second?.ok ? (JSON.parse(second.value) as CaseOutput).answer : null
					}
				});
				return;
			}
			samples.push({ seed, output, spec });
		});
	}
	return {
		result: finish('G2', collapse(failures), {
			sets: G2_SEEDS.length,
			ran: samples.length,
			isolation: batch.isolation ?? 'unknown'
		}),
		samples,
		isolation: batch.isolation
	};
}

/** At most this many failures of one kind are kept; the count says how many there were. */
const KEEP = 3;
function collapse(failures: GateFailure[]): GateFailure[] {
	const seen = new Map<string, number>();
	const out: GateFailure[] = [];
	for (const entry of failures) {
		const n = (seen.get(entry.code) ?? 0) + 1;
		seen.set(entry.code, n);
		if (n <= KEEP) out.push(entry);
	}
	for (const [code, n] of seen) {
		if (n > KEEP) {
			const last = out.filter((entry) => entry.code === code).at(-1);
			if (last) last.evidence = { ...(last.evidence as object), further_failures: n - KEEP };
		}
	}
	return out;
}

interface Verdict {
	accepted: boolean;
	verdict: string;
	reason: string | null;
	message: string | null;
}

/** What the checker said about why, for the report. */
function verdictEvidence(verdict: Verdict): Json {
	return verdict.message === null
		? { reason: verdict.reason }
		: { reason: verdict.reason, message: verdict.message };
}

async function ask(ports: GatePorts, spec: CheckerSpec, answer: Json): Promise<Verdict> {
	const outcome = await ports.verifier.check(spec, answer);
	if (
		outcome.verdict === 'inconclusive' &&
		outcome.reason !== null &&
		infrastructureReasons.has(outcome.reason)
	)
		throw new GateInfrastructureError(`The verifier could not decide (${outcome.reason}).`);
	return {
		accepted: outcome.verdict === 'correct',
		verdict: outcome.verdict,
		reason: outcome.reason,
		message: outcome.message
	};
}

function example(label: string, sample: Sample, tried: Json, verdict: string): Counterexample {
	return {
		label,
		seed: sample.seed,
		params: sample.output.params,
		correct: sample.output.answer,
		tried,
		verdict
	};
}

/** G4: the checker accepts the solver's answer, and the same answer in equivalent forms. */
async function runAcceptance(
	prepared: Prepared,
	samples: Sample[],
	ports: GatePorts
): Promise<GateResult> {
	const chosen = samples.slice(0, G4_SAMPLES);
	const failures: GateFailure[] = [];
	let forms = 0;
	try {
		await mapLimit(chosen, CONCURRENCY, async (sample) => {
			const answer = sample.output.answer;
			const variants: Variant[] = [
				{ label: 'as_computed', answer },
				...equivalentForms(sample.spec, answer)
			];
			forms += variants.length;
			for (const variant of variants) {
				const verdict = await ask(ports, sample.spec, variant.answer);
				if (verdict.accepted) continue;
				failures.push({
					code:
						variant.label === 'as_computed' ? 'solver_answer_rejected' : 'equivalent_form_rejected',
					message:
						variant.label === 'as_computed'
							? 'The checker rejects the answer that the solver computed.'
							: `The checker rejects the answer in the form "${variant.label}".`,
					seed: sample.seed,
					counterexample: example(variant.label, sample, variant.answer, verdict.verdict),
					...(verdict.reason === null ? {} : { evidence: verdictEvidence(verdict) })
				});
			}
		});
	} catch (error) {
		return errored('G4', error);
	}
	failures.sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0));
	return finish('G4', collapse(failures), { sets: chosen.length, forms_tried: forms });
}

/** G5: the checker rejects every distractor's answer and perturbations of the correct answer. */
async function runRejection(
	prepared: Prepared,
	samples: Sample[],
	ports: GatePorts
): Promise<GateResult> {
	const chosen = samples.slice(0, G5_SAMPLES);
	const failures: GateFailure[] = [];
	const accepted = new Map<string, number[]>();
	const names = new Set<string>();
	let tried = 0;
	try {
		await mapLimit(chosen, CONCURRENCY, async (sample) => {
			for (const distractor of sample.output.distractors) {
				names.add(distractor.misconception);
				if (distractor.answer === undefined) continue;
				tried += 1;
				const verdict = await ask(ports, sample.spec, distractor.answer);
				if (verdict.accepted) {
					accepted.set(distractor.misconception, [
						...(accepted.get(distractor.misconception) ?? []),
						sample.seed
					]);
				} else if (verdict.verdict === 'inconclusive') {
					failures.push({
						code: 'distractor_undecided',
						message: `The checker cannot decide the answer of the wrong-answer example "${distractor.misconception}".`,
						seed: sample.seed,
						counterexample: example(
							distractor.misconception,
							sample,
							distractor.answer,
							verdict.verdict
						),
						...(verdict.reason === null ? {} : { evidence: verdictEvidence(verdict) })
					});
				}
			}
			for (const variant of perturbations(sample.spec, sample.output.answer)) {
				tried += 1;
				const verdict = await ask(ports, sample.spec, variant.answer);
				if (verdict.accepted)
					failures.push({
						code: 'perturbation_accepted',
						message: `The checker accepts a changed answer ("${variant.label}").`,
						seed: sample.seed,
						counterexample: example(variant.label, sample, variant.answer, verdict.verdict)
					});
			}
		});
	} catch (error) {
		return errored('G5', error);
	}
	const degenerate: number[] = [];
	for (const [misconception, seeds] of accepted) {
		if (seeds.length > chosen.length * DEGENERATE_SHARE) {
			const sample = chosen.find((candidate) => candidate.seed === seeds[0])!;
			const answer =
				sample.output.distractors.find((d) => d.misconception === misconception)?.answer ?? null;
			failures.push({
				code: 'distractor_accepted',
				message: `The checker accepts the wrong-answer example "${misconception}" on ${seeds.length} of ${chosen.length} sets.`,
				seed: sample.seed,
				counterexample: example(misconception, sample, answer, 'correct'),
				evidence: { seeds }
			});
		} else {
			degenerate.push(...seeds);
		}
	}
	failures.sort((a, b) => (a.seed ?? 0) - (b.seed ?? 0));
	return finish('G5', collapse(failures), {
		sets: chosen.length,
		distractors: names.size,
		answers_tried: tried,
		// Sets on which a distractor equals the correct answer: they are removed from the variants.
		degenerate_seeds: [...new Set(degenerate)].sort((a, b) => a - b)
	});
}

export interface RunGatesOptions {
	/** Identifies the content that is run, to find out later whether the template has changed. */
	fingerprint: string;
	/** The clock in milliseconds: it times the gates and dates the report. */
	clock: () => number;
}

/**
 * Runs G1, G2, G4 and G5 in this order. A gate that depends on an earlier one is skipped when
 * that one did not pass. The report is `failed` when a gate failed, `error` when a service did not
 * answer and nothing failed, and `passed` otherwise.
 */
export async function runGates(
	template: GateTemplate,
	ports: GatePorts,
	options: RunGatesOptions
): Promise<ValidationReport> {
	const gates: GateResult[] = [];
	let isolation: string | null = null;
	let samples: ReportSample[] = [];

	const g1Failures = checkSchema(template, ports.schemas);
	const g1 = finish('G1', g1Failures, {});
	gates.push(g1);
	const timed = async <T extends { duration_ms: number }>(work: () => Promise<T>): Promise<T> => {
		const began = options.clock();
		const done = await work();
		done.duration_ms = Math.max(0, Math.round(options.clock() - began));
		return done;
	};

	if (g1.status === 'passed') {
		const prepared: Prepared = {
			template,
			spec: template.checkerSpec as CheckerSpec,
			generator: template.generatorCode as string,
			solver: template.solverCode as string
		};
		const began = options.clock();
		const execution = await runExecution(prepared, ports);
		execution.result.duration_ms = Math.max(0, Math.round(options.clock() - began));
		isolation = execution.isolation;
		samples = execution.samples.slice(0, REPORT_SAMPLES).map((sample) => ({
			seed: sample.seed,
			params: sample.output.params,
			answer: sample.output.answer
		}));
		gates.push(execution.result);
		if (execution.result.status === 'passed') {
			gates.push(await timed(() => runAcceptance(prepared, execution.samples, ports)));
			gates.push(await timed(() => runRejection(prepared, execution.samples, ports)));
		} else {
			gates.push(skipped('G4', 'G2'), skipped('G5', 'G2'));
		}
	} else {
		gates.push(skipped('G2', 'G1'), skipped('G4', 'G1'), skipped('G5', 'G1'));
	}

	const overall = gates.some((gate) => gate.status === 'failed')
		? 'failed'
		: gates.some((gate) => gate.status === 'error')
			? 'error'
			: 'passed';
	return {
		schema_version: 1,
		ran_at: new Date(options.clock()).toISOString(),
		overall,
		isolation,
		engine: ports.verifier.engine ?? null,
		fingerprint: options.fingerprint,
		gates,
		samples
	};
}

/** Which template status a report leads to: the status stays as it is when a service was down. */
export function statusAfterRun(
	report: Pick<ValidationReport, 'overall'>
): 'validated' | 'rejected' | null {
	if (report.overall === 'passed') return 'validated';
	if (report.overall === 'failed') return 'rejected';
	return null;
}

export { stable as stableJson };
