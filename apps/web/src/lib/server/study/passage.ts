import { error } from '@sveltejs/kit';
import { findPassage } from '@teach/db';
import type { PassageView } from '#lib/study/types.ts';
import { renderMarkdown } from '../markdown.ts';
import { contentLanguage, studiedCourse } from './access.ts';
import { isId } from '../courses/access.ts';
import type { StudyDeps } from './service.ts';

/**
 * One passage of the course material, rendered as the lecturer wrote it. Any member of the
 * course may read it; a passage of another course, or one that does not exist, is the same 404.
 */
export async function loadPassage(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	passageId: string
): Promise<PassageView> {
	const course = await studiedCourse(deps.db, user, courseId);
	if (!isId(passageId)) error(404, 'Not found');
	const passage = await findPassage(deps.db, course.id, passageId);
	if (!passage) error(404, 'Not found');
	return {
		id: passage.id,
		documentId: passage.documentId,
		filename: passage.filename,
		pageFrom: passage.pageFrom,
		pageTo: passage.pageTo,
		html: renderMarkdown(passage.contentMd, contentLanguage(course))
	};
}
