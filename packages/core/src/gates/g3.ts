import type { Json } from '../index';
import { errored, ask, finish, skipped, verdictEvidence } from './kit';
import { buildProgram, ORIGIN_ENTRY } from './prelude';
import { readDistractors } from './schema';
import { ResolveError, resolveChecker } from './resolve';
import {
	GateInfrastructureError,
	type GateFailure,
	type GatePorts,
	type GateResult,
	type GateTemplate,
	type OriginExtract
} from './types';

const LIMITS = { wallSeconds: 30, callSeconds: 10 };

interface OriginOutput {
	params: Json;
	lecturer: Json;
	solver: Json;
}

/**
 * G3 Origin: with the parameters of the lecturer's own task, the solver reproduces the lecturer's
 * answer. The strongest check there is, because it compares against something a person wrote.
 * The answer and the parameters come from a model reading the solution, so a failure is not the
 * end of the template: the report carries both values for a person (`manual_review`).
 */
export async function runOrigin(
	template: GateTemplate,
	generator: string,
	solver: string,
	origin: OriginExtract | null | undefined,
	ports: GatePorts
): Promise<GateResult> {
	if (origin === null || origin === undefined || origin.code.trim() === '')
		return skipped('G3', 'no origin task with a solution');
	const spec = template.checkerSpec;
	if (spec === null) return skipped('G3', 'G1');
	const program = buildProgram({
		generator,
		solver,
		distractors: readDistractors(template.distractors) ?? [],
		origin: origin.code
	});
	let batch;
	try {
		batch = await ports.runner.runCases(program, ORIGIN_ENTRY, [0], LIMITS);
	} catch (error) {
		return errored('G3', error);
	}
	const failures: GateFailure[] = [];
	const source: Json | undefined = origin.solutionText;
	const evidence = (extra: Record<string, Json>): Json =>
		source === undefined ? extra : { ...extra, lecturer_solution: source };
	const first = batch.results[0];
	if (batch.loadError) {
		failures.push({
			code: 'origin_load_error',
			message: 'The code that reads the lecturer’s task does not load.',
			evidence: evidence({ type: batch.loadError.type, message: batch.loadError.message })
		});
	} else if (first === undefined || !first.ok) {
		failures.push({
			code: 'origin_run_error',
			message: 'The solver or the lecturer’s task failed on the original parameters.',
			evidence: evidence(
				first === undefined
					? { status: batch.status }
					: { type: first.error.type, message: first.error.message, stdout: first.stdout }
			)
		});
	} else {
		let output: OriginOutput | undefined;
		try {
			output = JSON.parse(first.value) as OriginOutput;
		} catch {
			failures.push({ code: 'bad_output', message: 'The result is not readable.' });
		}
		if (output !== undefined) {
			const primitive = ports.schemas.answerPrimitive(spec);
			const shape = ports.schemas.parseAnswer(primitive, output.lecturer);
			if (!shape.ok) {
				failures.push({
					code: 'origin_answer_shape',
					message: `The lecturer’s answer is not a valid ${primitive} answer.`,
					evidence: evidence({ answer: output.lecturer, issues: shape.issues })
				});
			} else {
				try {
					const resolved = resolveChecker(spec, output.params, output.lecturer);
					const verdict = await ask(ports, resolved, output.solver);
					if (!verdict.accepted)
						failures.push({
							code: 'origin_mismatch',
							message:
								'With the original parameters the solver does not give the lecturer’s answer.',
							evidence: evidence({
								lecturer: output.lecturer,
								solver: output.solver,
								...(verdictEvidence(verdict) as Record<string, Json>)
							}),
							counterexample: {
								label: 'origin',
								seed: 0,
								params: output.params,
								correct: output.lecturer,
								tried: output.solver,
								verdict: verdict.verdict
							}
						});
				} catch (error) {
					if (error instanceof GateInfrastructureError) return errored('G3', error);
					if (!(error instanceof ResolveError)) throw error;
					failures.push({ code: 'checker_unresolved', message: error.message });
				}
			}
		}
	}
	return finish('G3', failures, { checked: 1 });
}
