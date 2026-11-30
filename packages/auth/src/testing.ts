import { createSessionAuth, type SessionEnderDeps } from './sessions';

/**
 * For tests of whatever ends sessions. It makes sessions with Better Auth's own code, the way
 * a sign-in does, and asks Better Auth's own lookup whether a session still holds.
 */
export interface SessionProbe {
	/** Starts a session for a person and resolves with its token. */
	signIn(userId: string): Promise<string>;
	/** Whether Better Auth still accepts the session with this token. */
	authenticates(token: string): Promise<boolean>;
}

export function createSessionProbe(deps: SessionEnderDeps): SessionProbe {
	const auth = createSessionAuth(deps);
	return {
		async signIn(userId) {
			const { internalAdapter } = await auth.$context;
			return (await internalAdapter.createSession(userId)).token;
		},
		async authenticates(token) {
			const { internalAdapter } = await auth.$context;
			return (await internalAdapter.findSession(token)) !== null;
		}
	};
}
