import { redirect } from '@sveltejs/kit';
import { safeRedirectTarget } from '#lib/redirect.ts';
import { requireUser, signInPath } from '#lib/server/auth/guard.ts';
import { signOutFromEvent } from '#lib/server/auth/index.ts';
import type { Actions, PageServerLoad } from './$types';

// Signing out is a form that is posted, so that no link, image or prefetch can do it.
// SvelteKit refuses a form that another site posts. Opening the address leads to the start.
export const load: PageServerLoad = () => redirect(303, '/');

/** Where to go after signing out: the sign-in page, or the invitation link a person came from. */
async function destination(request: Request): Promise<string> {
	let value: FormDataEntryValue | null;
	try {
		value = (await request.formData()).get('redirectTo');
	} catch {
		// A request that is not a form has nowhere in particular to go.
		return signInPath;
	}
	const target = typeof value === 'string' ? safeRedirectTarget(value, signInPath) : signInPath;
	return target.startsWith('/invite/') ? target : signInPath;
}

export const actions: Actions = {
	default: async (event) => {
		requireUser(event);
		const back = await destination(event.request);
		await signOutFromEvent(event);
		redirect(303, back);
	}
};
