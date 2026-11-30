import { z } from 'zod';
import {
	claimsResultSchema,
	elaborateResultSchema,
	errorBodySchema,
	healthSchema,
	probeResultSchema,
	proveResultSchema,
	engineSchema,
	type ClaimsResult,
	type ElaborateResult,
	type LeanClaim,
	type LeanEngine,
	type LeanHealth,
	type LeanStatement,
	type ProbeResult,
	type ProveResult
} from './protocol';

export const defaultLeanUrl = 'http://127.0.0.1:8003';
/** What one check may take in the service. Mathlib start-up alone is several seconds. */
export const defaultLeanTimeoutMs = 60_000;
const transportSlackMs = 10_000;

/** The service cannot be reached or did not answer in time. The job tries again. */
export class LeanUnavailableError extends Error {
	readonly reason: 'network' | 'timeout' | 'busy' | 'server';
	constructor(
		reason: 'network' | 'timeout' | 'busy' | 'server',
		message: string,
		options?: ErrorOptions
	) {
		super(message, options);
		this.name = 'LeanUnavailableError';
		this.reason = reason;
	}
}

/** The service refused the text: a hostile or malformed part. Never the learner's verdict by itself. */
export class LeanRefusedError extends Error {
	readonly code: string;
	readonly findings: { code: string; detail: string; line: number }[];
	constructor(
		code: string,
		message: string,
		findings: { code: string; detail: string; line: number }[]
	) {
		super(message);
		this.name = 'LeanRefusedError';
		this.code = code;
		this.findings = findings;
	}
}

export class LeanProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'LeanProtocolError';
	}
}

export interface LeanClientOptions {
	baseUrl?: string;
	fetch?: typeof fetch;
	timeoutMs?: number;
}

export interface CallOptions {
	timeoutMs?: number;
	signal?: AbortSignal;
}

export interface LeanClient {
	/** A2 */
	elaborate(statement: LeanStatement, options?: CallOptions): Promise<ElaborateResult>;
	/** A3, T7 with a tactic proof */
	prove(statement: LeanStatement, proof: string, options?: CallOptions): Promise<ProveResult>;
	/** T3, T4, T6: one result per claim, or a refutation of every claim with `refute` */
	claims(
		statement: LeanStatement,
		steps: LeanClaim[],
		options?: CallOptions & { refute?: string }
	): Promise<ClaimsResult>;
	/** T7: every claim as a `have`, checked against the approved statement */
	assemble(
		statement: LeanStatement,
		steps: LeanClaim[],
		options?: CallOptions
	): Promise<ProveResult>;
	/** T6: the formaliser's own proof of one claim */
	proveStep(
		statement: LeanStatement,
		steps: LeanClaim[],
		index: number,
		proof: string,
		options?: CallOptions
	): Promise<ProveResult>;
	/** A4 */
	probe(
		statement: LeanStatement,
		options?: CallOptions & { trivial?: string[]; contradiction?: string[] }
	): Promise<ProbeResult>;
	health(): Promise<LeanHealth>;
	version(): Promise<LeanEngine>;
}

export function createLeanClient(options: LeanClientOptions = {}): LeanClient {
	const baseUrl = (options.baseUrl ?? defaultLeanUrl).replace(/\/+$/, '');
	const send = options.fetch ?? fetch;
	const defaultTimeout = options.timeoutMs ?? defaultLeanTimeoutMs;

	async function request<T>(
		path: string,
		init: RequestInit,
		schema: z.ZodType<T>,
		timeoutMs: number,
		outer?: AbortSignal
	): Promise<T> {
		const signal = outer
			? AbortSignal.any([outer, AbortSignal.timeout(timeoutMs + transportSlackMs)])
			: AbortSignal.timeout(timeoutMs + transportSlackMs);
		let response: Response;
		try {
			response = await send(`${baseUrl}${path}`, { ...init, signal });
		} catch (error) {
			if (outer?.aborted) throw error;
			const timedOut =
				error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
			throw new LeanUnavailableError(
				timedOut ? 'timeout' : 'network',
				timedOut ? 'The Lean service did not answer in time' : 'The Lean service cannot be reached',
				{ cause: error }
			);
		}
		const text = await response.text();
		let body: unknown;
		try {
			body = JSON.parse(text);
		} catch {
			throw new LeanUnavailableError(
				'server',
				`The Lean service answered ${response.status} with no JSON`
			);
		}
		if (response.status === 422) {
			const parsed = errorBodySchema.safeParse(body);
			if (!parsed.success)
				throw new LeanProtocolError('The Lean service refused a text without saying why');
			throw new LeanRefusedError(
				parsed.data.error.code,
				parsed.data.error.message,
				parsed.data.error.findings ?? []
			);
		}
		if (response.status === 503)
			throw new LeanUnavailableError('busy', 'All Lean slots are in use');
		if (!response.ok)
			throw new LeanUnavailableError('server', `The Lean service answered ${response.status}`);
		const parsed = schema.safeParse(body);
		if (!parsed.success)
			throw new LeanProtocolError('The Lean service answered in a shape this client does not know');
		return parsed.data;
	}

	function post<T>(
		path: string,
		body: Record<string, unknown>,
		schema: z.ZodType<T>,
		call?: CallOptions
	) {
		const timeoutMs = call?.timeoutMs ?? defaultTimeout;
		return request(
			path,
			{
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ ...body, timeout_ms: timeoutMs })
			},
			schema,
			timeoutMs,
			call?.signal
		);
	}

	const steps = (list: LeanClaim[]) =>
		list.map((s) => ({ claim: s.claim, tactic: s.tactic, facts: s.facts }));

	return {
		elaborate: (statement, call) =>
			post('/v1/elaborate', { statement }, elaborateResultSchema, call),
		prove: (statement, proof, call) =>
			post('/v1/prove', { statement, proof }, proveResultSchema, call),
		claims: (statement, list, call) =>
			post(
				'/v1/claims',
				{ statement, steps: steps(list), ...(call?.refute ? { refute: call.refute } : {}) },
				claimsResultSchema,
				call
			),
		assemble: (statement, list, call) =>
			post('/v1/assemble', { statement, steps: steps(list) }, proveResultSchema, call),
		proveStep: (statement, list, index, proof, call) =>
			post(
				'/v1/prove_step',
				{ statement, steps: steps(list), index, proof },
				proveResultSchema,
				call
			),
		probe: (statement, call) =>
			post(
				'/v1/probe',
				{
					statement,
					...(call?.trivial ? { trivial: call.trivial } : {}),
					...(call?.contradiction ? { contradiction: call.contradiction } : {})
				},
				probeResultSchema,
				call
			),
		health: () => request('/health', { method: 'GET' }, healthSchema, 5_000),
		version: () => request('/version', { method: 'GET' }, engineSchema, 20_000)
	};
}
