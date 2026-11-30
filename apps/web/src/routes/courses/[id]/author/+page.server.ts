import { redirect } from '@sveltejs/kit';
import { requireAuthor } from '#lib/server/author/access.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	await requireAuthor(authorDeps(), event, event.params.id);
	redirect(303, `/courses/${event.params.id}/author/templates`);
};
