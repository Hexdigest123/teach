import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import type { PageServerLoad } from './$types';

/** The settings open on their first section. */
export const load: PageServerLoad = (event) => {
	requireUser(event);
	redirect(307, '/settings/profile');
};
