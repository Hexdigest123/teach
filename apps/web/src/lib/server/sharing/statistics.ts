import { MIN_STATISTICS_ANSWERS, itemStatistics, type Db } from '@teach/db';
import { requireCourseAction, type CourseEvent } from '../courses/access.ts';

/**
 * Aggregate statistics of the items of a course, for the people who build it. Answers are counted
 * over every member and shown only from `MIN_STATISTICS_ANSWERS` answers on; no row names a
 * person, an answer or the time of one attempt.
 */
export async function loadStatistics(db: Db, event: CourseEvent, courseId: string) {
	const { membership } = await requireCourseAction(db, event, courseId, 'view_statistics');
	const items = await itemStatistics(db, courseId);
	return {
		course: { id: membership.course.id, title: membership.course.title },
		minimum: MIN_STATISTICS_ANSWERS,
		items: items.map((entry) => ({
			itemId: entry.itemId,
			prompt: entry.promptMd.length > 160 ? `${entry.promptMd.slice(0, 160)}…` : entry.promptMd,
			answers: entry.answers,
			correctPercent: entry.correctRate === null ? null : Math.round(entry.correctRate * 100),
			medianSeconds: entry.medianSeconds
		}))
	};
}
