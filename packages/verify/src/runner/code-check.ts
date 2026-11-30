import type { JsonValue } from '../answers';
import type { CheckResult } from '../result';
import { fromWire, Float, Opaque, Tuple, type Plain } from './wire';
import { runLearnerFunctions, type FunctionCalls } from './run';
import type { Runner, RunLimits } from './client';

/**
 * One hidden test of a code item as it is stored in `item.tests.hidden`: the arguments the
 * learner's function is called with and, next to them, the reference output. The reference
 * output is read by the caller after the run and never given to the runner.
 */
export interface HiddenTest {
	entry?: string;
	input: unknown[];
	output?: unknown;
}

export interface CodeTests {
	entryPoints: readonly string[];
	hidden: readonly unknown[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** JSON from the database to a value of the runner: whole numbers are ints, other numbers floats. */
export function toPlain(value: unknown, depth = 0): Plain {
	if (depth > 30) throw new Error('hidden test is nested too deeply');
	if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
	if (typeof value === 'number') return Number.isSafeInteger(value) ? value : new Float(value);
	if (Array.isArray(value)) return value.map((entry) => toPlain(entry, depth + 1));
	throw new Error('a hidden input holds a value the runner cannot take');
}

/** A value the runner returned as JSON, for the comparison in the verifier. */
export function plainToJson(value: Plain, depth = 0): JsonValue {
	if (depth > 30) return null;
	if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
	if (typeof value === 'bigint') {
		const number = Number(value);
		return Number.isSafeInteger(number) ? number : value.toString();
	}
	if (typeof value === 'number') return value;
	if (value instanceof Float)
		return Number.isFinite(value.value) ? value.value : String(value.value);
	if (value instanceof Tuple) return value.items.map((entry) => plainToJson(entry, depth + 1));
	if (value instanceof Opaque) return { _opaque: value.type };
	if (value instanceof Uint8Array) return Array.from(value);
	if (value instanceof Set) {
		return [...value]
			.map((entry) => plainToJson(entry, depth + 1))
			.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
	}
	if (value instanceof Map) {
		const result: Record<string, JsonValue> = {};
		for (const [key, entry] of value) {
			const name = plainToJson(key, depth + 1);
			result[typeof name === 'string' ? name : JSON.stringify(name)] = plainToJson(
				entry,
				depth + 1
			);
		}
		return result;
	}
	return value.map((entry) => plainToJson(entry, depth + 1));
}

export type CodeRun =
	| { kind: 'outputs'; outputs: JsonValue[]; isolation: string }
	/** The learner's code is wrong in a way that needs no comparison: it does not load, or it never finished. */
	| {
			kind: 'failed';
			reason: 'load_error' | 'timeout' | 'crashed';
			message: string;
			cases: boolean[];
	  }
	/** The runner failed, not the code. Never a verdict. */
	| { kind: 'inconclusive'; reason: 'busy' | 'timeout' | 'internal_error'; message: string };

/**
 * Runs the learner's functions on the hidden inputs and returns what they returned, one output
 * per hidden test in the order of the list. A call that raised gives `{ _error: <type> }` for
 * that test so that the comparison fails it without failing the others.
 */
export async function runHiddenTests(
	runner: Runner,
	code: string,
	tests: CodeTests,
	limits?: RunLimits
): Promise<CodeRun> {
	const defaultEntry = tests.entryPoints[0];
	const rows = tests.hidden.map((entry, index) => {
		if (!isRecord(entry) || !Array.isArray(entry.input))
			throw new Error(`hidden test ${index + 1} has no input list`);
		const entryName = typeof entry.entry === 'string' ? entry.entry : defaultEntry;
		if (entryName === undefined) throw new Error('the item names no entry point');
		return { index, entry: entryName, input: entry.input.map((a) => toPlain(a)) };
	});
	const byEntry = new Map<string, typeof rows>();
	for (const row of rows) byEntry.set(row.entry, [...(byEntry.get(row.entry) ?? []), row]);
	const functions: FunctionCalls[] = [...byEntry].map(([entry, group]) => ({
		entry,
		inputs: group.map((row) => row.input)
	}));

	const run = await runLearnerFunctions(runner, { code, functions, limits });
	if (run.kind === 'inconclusive') {
		const reason =
			run.code === 'busy' ? 'busy' : run.code === 'timeout' ? 'timeout' : 'internal_error';
		return { kind: 'inconclusive', reason, message: run.message };
	}
	const none = rows.map(() => false);
	const outputs: JsonValue[] = rows.map(() => null);
	for (const outcome of run.functions) {
		if (outcome.kind === 'load_error') {
			return {
				kind: 'failed',
				reason: 'load_error',
				message: `${outcome.error.type}: ${outcome.error.message}`.slice(0, 300),
				cases: none
			};
		}
		if (outcome.status !== 'ok') {
			const reason =
				outcome.status === 'timeout' || outcome.status === 'cpu_limit' ? 'timeout' : 'crashed';
			return {
				kind: 'failed',
				reason,
				message: `The code stopped: ${outcome.status}`,
				cases: none
			};
		}
		const group = byEntry.get(outcome.entry)!;
		outcome.results.forEach((result, position) => {
			const row = group[position]!;
			outputs[row.index] = result.ok
				? plainToJson(fromWire(result.value))
				: { _error: result.error.type };
		});
	}
	return { kind: 'outputs', outputs, isolation: run.isolation.level };
}

/** The result of a code check that the learner's own code decided, in the shape of the verifier's. */
export function failedCodeResult(
	run: Extract<CodeRun, { kind: 'failed' }>,
	engine: string
): CheckResult {
	return {
		verdict: 'incorrect',
		score: 0,
		reason: run.reason,
		message: run.message,
		details: { cases: run.cases },
		primitive: 'code_io',
		source: 'tests',
		engine,
		elapsed_ms: 0
	};
}
