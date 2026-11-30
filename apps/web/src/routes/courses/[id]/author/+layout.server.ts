import { requireAuthor } from '#lib/server/author/access.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
	const { course } = await requireAuthor(authorDeps(), event, event.params.id);
	return { course: { id: course.id, title: course.title } };
};
