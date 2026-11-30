import { requireSourceManager } from '#lib/server/courses/access.ts';
import { getDb } from '#lib/server/connections.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => {
	const { membership } = await requireSourceManager(getDb(), event, event.params.id);
	return { course: { id: membership.course.id, title: membership.course.title } };
};
