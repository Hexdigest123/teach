// The calls the browser makes to Better Auth. Browser-only code: it knows the
// paths the app exposes (see exposedPaths in server/auth/handler.ts) and
// imports nothing from the server.

/** Where Better Auth's handler answers; authBasePath in server/auth/handler.ts is the same. */
const basePath = '/api/auth';

export interface Answer {
	ok: boolean;
	status: number;
	body: unknown;
	/** What the server said about when to try again, in seconds. */
	retryAfterSeconds?: number;
}

/** The seconds in a Retry-After style header, when it holds a positive whole number. */
function secondsIn(value: string | null): number | undefined {
	if (value === null || !/^\d+$/.test(value.trim())) return undefined;
	const seconds = Number(value);
	return seconds > 0 ? seconds : undefined;
}

/**
 * What the server answered, or undefined when there was no answer: the
 * network failed, or the request was aborted through `signal`.
 */
export async function ask(
	path: string,
	init: RequestInit,
	signal?: AbortSignal
): Promise<Answer | undefined> {
	try {
		const response = await fetch(`${basePath}${path}`, { ...init, signal });
		const body: unknown = await response.json().catch(() => null);
		return {
			ok: response.ok,
			status: response.status,
			body,
			retryAfterSeconds:
				secondsIn(response.headers.get('x-retry-after')) ??
				secondsIn(response.headers.get('retry-after'))
		};
	} catch {
		return undefined;
	}
}

/** A POST with a JSON body. */
export function postJson(
	path: string,
	body: unknown,
	signal?: AbortSignal
): Promise<Answer | undefined> {
	return ask(
		path,
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		},
		signal
	);
}

/** The `code` of an error that Better Auth sent, such as INVALID_OTP. */
export function codeOf(body: unknown): string | undefined {
	return typeof body === 'object' &&
		body !== null &&
		'code' in body &&
		typeof body.code === 'string'
		? body.code
		: undefined;
}
