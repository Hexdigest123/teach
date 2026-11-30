import { z } from 'zod';
import { checkerSpecSchema, type CheckerSpec } from './specs';
import { checkResultSchema, healthSchema, primitivesSchema } from './result';
import type { CheckResult, VerifierHealth } from './result';

/** The check path has two seconds in total; the verifier gets most of them. */
export const defaultCheckTimeoutMs = 1500;
/** What the HTTP request may take beyond the time limit the verifier is given. */
const transportSlackMs = 500;
export const defaultVerifierUrl = 'http://localhost:8001';

/** The verifier cannot be reached or did not answer in time. The attempt stays pending. */
export class VerifierUnavailableError extends Error {
	readonly reason: 'network' | 'timeout' | 'server';
	constructor(reason: 'network' | 'timeout' | 'server', message: string, options?: ErrorOptions) {
		super(message, options);
		this.name = 'VerifierUnavailableError';
		this.reason = reason;
	}
}

/** The checker specification was refused. This is an authoring error, never the learner's. */
export class VerifierSpecError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'VerifierSpecError';
	}
}

/** The service answered with something this client does not understand. */
export class VerifierProtocolError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'VerifierProtocolError';
	}
}

export interface VerifierClientOptions {
	/** Default `VERIFIER_URL` or http://localhost:8001. */
	baseUrl?: string;
	fetch?: typeof fetch;
	/** Time limit of a check unless the call sets one. */
	timeoutMs?: number;
}

export interface CheckOptions {
	/** Passed to the verifier as the limit of the worker and used, plus slack, as the request timeout. */
	timeoutMs?: number;
	signal?: AbortSignal;
}

const errorBodySchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

export interface VerifierClient {
	/**
	 * Checks an answer against a specification. Resolves with a result for every outcome the
	 * checker reaches, including `inconclusive` with reason `timeout` or `invalid_answer`.
	 * Rejects with VerifierUnavailableError when the service cannot be reached, with
	 * VerifierSpecError for a wrong specification.
	 */
	check(spec: CheckerSpec, answer: unknown, options?: CheckOptions): Promise<CheckResult>;
	health(): Promise<VerifierHealth>;
	/** The primitives the running service knows, with the source of their verdicts. */
	primitives(): Promise<z.infer<typeof primitivesSchema>>;
}

export function createVerifierClient(options: VerifierClientOptions = {}): VerifierClient {
	const baseUrl = (options.baseUrl ?? defaultVerifierUrl).replace(/\/+$/, '');
	const send = options.fetch ?? fetch;
	const defaultTimeout = options.timeoutMs ?? defaultCheckTimeoutMs;

	async function request(path: string, init: RequestInit, timeoutMs: number, outer?: AbortSignal) {
		const signal = outer
			? AbortSignal.any([outer, AbortSignal.timeout(timeoutMs)])
			: AbortSignal.timeout(timeoutMs);
		try {
			return await send(`${baseUrl}${path}`, { ...init, signal });
		} catch (error) {
			if (outer?.aborted) throw error;
			const timedOut =
				error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
			throw new VerifierUnavailableError(
				timedOut ? 'timeout' : 'network',
				timedOut ? 'The verifier did not answer in time' : 'The verifier cannot be reached',
				{ cause: error }
			);
		}
	}

	async function json(response: Response): Promise<unknown> {
		try {
			return await response.json();
		} catch {
			throw new VerifierProtocolError('The verifier did not answer with JSON');
		}
	}

	return {
		async check(spec, answer, call = {}) {
			const parsed = checkerSpecSchema.safeParse(spec);
			if (!parsed.success) {
				throw new VerifierSpecError(
					parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')
				);
			}
			const timeoutMs = call.timeoutMs ?? defaultTimeout;
			const response = await request(
				'/check',
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ checker_spec: parsed.data, answer, timeout_ms: timeoutMs })
				},
				timeoutMs + transportSlackMs,
				call.signal
			);
			if (response.status >= 500) {
				throw new VerifierUnavailableError(
					'server',
					`The verifier failed with status ${response.status}`
				);
			}
			const body = await json(response);
			if (response.status === 422) {
				const failure = errorBodySchema.safeParse(body);
				throw new VerifierSpecError(
					failure.success ? failure.data.error.message : 'The specification was refused'
				);
			}
			if (!response.ok) throw new VerifierProtocolError(`Unexpected status ${response.status}`);
			const result = checkResultSchema.safeParse(body);
			if (!result.success) throw new VerifierProtocolError('The result has an unexpected shape');
			return result.data;
		},

		async health() {
			const response = await request('/health', { method: 'GET' }, 3000);
			if (!response.ok) throw new VerifierUnavailableError('server', `Status ${response.status}`);
			const parsed = healthSchema.safeParse(await json(response));
			if (!parsed.success)
				throw new VerifierProtocolError('The health report has an unexpected shape');
			return parsed.data;
		},

		async primitives() {
			const response = await request('/primitives', { method: 'GET' }, 3000);
			if (!response.ok) throw new VerifierUnavailableError('server', `Status ${response.status}`);
			const parsed = primitivesSchema.safeParse(await json(response));
			if (!parsed.success)
				throw new VerifierProtocolError('The primitive list has an unexpected shape');
			return parsed.data;
		}
	};
}
