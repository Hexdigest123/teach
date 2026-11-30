import { redirect } from '@sveltejs/kit';
import { requireUser, signInPath } from '#lib/server/auth/guard.ts';
import { signOutFromEvent } from '#lib/server/auth/index.ts';
import type { Actions, PageServerLoad } from './$types';

// Signing out is a form that is posted, so that no link, image or prefetch can do it.
// SvelteKit refuses a form that another site posts. Opening the address leads to the start.
export const load: PageServerLoad = () => redirect(303, '/');

export const actions: Actions = {
	default: async (event) => {
		requireUser(event);
		await signOutFromEvent(event);
		redirect(303, signInPath);
	}
};
