export type CheckStatus = 'ok' | 'fail';

export interface Health {
	status: CheckStatus;
	checks: Record<string, CheckStatus>;
}

export interface HealthOptions {
	/** How long one check may take. */
	timeoutMs?: number;
	/** Called for each failed check with a reason that is safe to log. */
	onFailure?: (check: string, reason: string) => void;
}

class TimeoutError extends Error {
	override name = 'TimeoutError';
}

/**
 * An error code or, without one, the name of the error class. Never the
 * message, which may quote a host name or a user.
 */
function reasonOf(error: unknown): string {
	for (let current = error; current instanceof Error; current = current.cause) {
		if ('code' in current && typeof current.code === 'string') return current.code;
	}
	return error instanceof Error ? error.name : 'unknown';
}

/**
 * Runs all checks at once and waits for each no longer than the time limit.
 * Never throws: a check that throws, rejects or does not answer has failed.
 */
export async function checkHealth(
	checks: Record<string, () => Promise<unknown>>,
	options: HealthOptions = {}
): Promise<Health> {
	const { timeoutMs = 2_000, onFailure } = options;

	const results = await Promise.all(
		Object.entries(checks).map(async ([name, check]): Promise<[string, CheckStatus]> => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timeout = new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new TimeoutError('no answer in time')), timeoutMs);
			});
			try {
				await Promise.race([check(), timeout]);
				return [name, 'ok'];
			} catch (error) {
				onFailure?.(name, reasonOf(error));
				return [name, 'fail'];
			} finally {
				clearTimeout(timer);
			}
		})
	);

	return {
		status: results.every(([, status]) => status === 'ok') ? 'ok' : 'fail',
		checks: Object.fromEntries(results)
	};
}
