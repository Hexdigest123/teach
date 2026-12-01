import type { CheckerSpec, Json } from '../index';
import {
	GateInfrastructureError,
	type Counterexample,
	type GateFailure,
	type GateId,
	type GatePorts,
	type GateResult,
	type Sample
} from './types';

/** Reasons that mean the service failed, not that the answer is wrong. */
const infrastructureReasons = new Set(['timeout', 'busy', 'internal_error']);

export async function mapLimit<T, R>(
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

export function finish(
	id: GateId,
	failures: GateFailure[],
	stats: GateResult['stats']
): GateResult {
	return {
		id,
		status: failures.length === 0 ? 'passed' : 'failed',
		duration_ms: 0,
		failures,
		stats
	};
}

export function skipped(id: GateId, reason: string): GateResult {
	return { id, status: 'skipped', duration_ms: 0, failures: [], stats: { reason } };
}

export function errored(id: GateId, error: unknown): GateResult {
	const message = error instanceof Error ? error.message : String(error);
	return {
		id,
		status: 'error',
		duration_ms: 0,
		failures: [{ code: 'service_unavailable', message }],
		stats: {}
	};
}

export const stable = (value: unknown): string => JSON.stringify(sortKeys(value));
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

/** At most this many failures of one kind are kept; the count says how many there were. */
const KEEP = 3;
export function collapse(failures: GateFailure[]): GateFailure[] {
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

export interface Verdict {
	accepted: boolean;
	verdict: string;
	reason: string | null;
	message: string | null;
}

/** What the checker said about why, for the report. */
export function verdictEvidence(verdict: Verdict): Json {
	return verdict.message === null
		? { reason: verdict.reason }
		: { reason: verdict.reason, message: verdict.message };
}

export async function ask(ports: GatePorts, spec: CheckerSpec, answer: Json): Promise<Verdict> {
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

export function example(
	label: string,
	sample: Sample,
	tried: Json,
	verdict: string
): Counterexample {
	return {
		label,
		seed: sample.seed,
		params: sample.output.params,
		correct: sample.output.answer,
		tried,
		verdict
	};
}

/** The options (or pieces) that a choice or ordering item shows next to its text. */
export function optionsOf(params: Json): { id: string; text: string }[] {
	const list =
		(params as { options?: unknown; pieces?: unknown } | null)?.options ??
		(params as { pieces?: unknown } | null)?.pieces;
	if (!Array.isArray(list)) return [];
	return list.flatMap((entry) => {
		const { id, text_md } = (entry ?? {}) as { id?: unknown; text_md?: unknown };
		return typeof id === 'string' && typeof text_md === 'string' ? [{ id, text: text_md }] : [];
	});
}
