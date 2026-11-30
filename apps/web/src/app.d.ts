import type { SessionInfo, SessionUser } from '#lib/server/auth/types.ts';
import type { Theme } from '#lib/theme.ts';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		interface Error {
			status: number;
			message: string;
			/** Says what the answer asks of the page, such as `step_up_required`. */
			code?: string;
		}
		interface Locals {
			theme: Theme;
			/** The signed-in person, or null. Set by the authentication hook on every request. */
			user: SessionUser | null;
			session: SessionInfo | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
