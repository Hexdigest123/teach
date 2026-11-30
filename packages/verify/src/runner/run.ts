import {
	RunnerError,
	type CallResult,
	type Isolation,
	type RunLimits,
	type RunnerErrorCode,
	type Runner,
	type RunResponse
} from './client';
import { toWire, type Plain } from './wire';

/** One function of the learner's code and the inputs to call it with. */
export interface FunctionCalls {
	entry: string;
	inputs: readonly (readonly Plain[])[];
}

export type FunctionOutcome =
	| {
			entry: string;
			kind: 'outputs';
			/** `ok`, or why the execution stopped early; `results` has one entry per input. */
			status: RunResponse['status'];
			results: CallResult[];
			stderr: string;
			timing: RunResponse['timing'];
	  }
	| {
			/** The code does not load or does not define the function. */
			entry: string;
			kind: 'load_error';
			error: { type: string; message: string };
			stdout: string;
	  };

/**
 * What the verifier gets: outputs, never a verdict. `inconclusive` means the
 * runner itself failed (unreachable, busy, malformed answer); that must never
 * be turned into a pass or into a fail for the learner.
 */
export type LearnerRun =
	| { kind: 'completed'; isolation: Isolation; functions: FunctionOutcome[] }
	| { kind: 'inconclusive'; code: RunnerErrorCode; message: string };

export interface RunLearnerFunctionsOptions {
	code: string;
	functions: readonly FunctionCalls[];
	limits?: RunLimits;
}

/**
 * Runs the learner's functions on the given inputs, one fresh sandboxed process
 * per function, and returns what they returned. The expected outputs are not a
 * parameter: the caller compares the returned values with its own reference
 * outputs after this call, outside the runner.
 */
export async function runLearnerFunctions(
	runner: Runner,
	options: RunLearnerFunctionsOptions
): Promise<LearnerRun> {
	const outcomes: FunctionOutcome[] = [];
	let isolation: Isolation | null = null;
	for (const fn of options.functions) {
		let response: RunResponse;
		try {
			response = await runner.run({
				code: options.code,
				entry: fn.entry,
				inputs: fn.inputs.map((args) => args.map((a) => toWire(a))),
				limits: options.limits
			});
		} catch (error) {
			if (error instanceof RunnerError) {
				return { kind: 'inconclusive', code: error.code, message: error.message };
			}
			throw error;
		}
		isolation ??= response.isolation;
		if (response.status === 'load_error' && response.loadError) {
			outcomes.push({
				entry: fn.entry,
				kind: 'load_error',
				error: response.loadError.error,
				stdout: response.loadError.stdout
			});
			continue;
		}
		if (response.results.length !== fn.inputs.length) {
			return {
				kind: 'inconclusive',
				code: 'bad_response',
				message: 'the runner returned a different number of results than inputs'
			};
		}
		outcomes.push({
			entry: fn.entry,
			kind: 'outputs',
			status: response.status,
			results: response.results,
			stderr: response.stderr,
			timing: response.timing
		});
	}
	return {
		kind: 'completed',
		isolation: isolation ?? { name: 'none', level: 'none' },
		functions: outcomes
	};
}
