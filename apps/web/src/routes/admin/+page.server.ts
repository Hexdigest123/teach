import { redirect } from '@sveltejs/kit';
import { requireAdmin } from '#lib/server/auth/guard.ts';
import type { PageServerLoad } from './$types';

/** The admin area opens on its first section. */
export const load: PageServerLoad = (event) => {
	requireAdmin(event);
	redirect(307, '/admin/invitations');
};
