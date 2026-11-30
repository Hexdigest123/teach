import type { Db } from '../client';
import type { Course } from '../queries/course';
import { createCourseWithOwner } from '../queries/course-member';
import { createItem } from '../queries/item';
import { createItemTemplate } from '../queries/item-template';
import { createSkill } from '../queries/skill';
import { m2Items, m2Skills } from './m2-course-items';

export interface SeededCourse {
	course: Course;
	itemIds: string[];
}

export const m2CourseTitle = 'Fundamentals check';

/**
 * Creates the hand-written course of M2 for an owner: five skills and one active item for
 * each task, every item with its own template. Not idempotent: a second call makes a second
 * course, which the command refuses by looking for the title first.
 */
export async function seedM2Course(db: Db, ownerId: string): Promise<SeededCourse> {
	// The owner is the first member of the course and is enrolled in it.
	const course = await createCourseWithOwner(db, { ownerId, title: m2CourseTitle, locale: 'en' });
	return db.transaction(async (tx) => {
		const skillIds = new Map<string, string>();
		for (const [slug, name] of Object.entries(m2Skills)) {
			const skill = await createSkill(tx, { courseId: course.id, slug, name, status: 'approved' });
			skillIds.set(slug, skill.id);
		}
		const itemIds: string[] = [];
		for (const entry of m2Items) {
			const skills = [{ skillId: skillIds.get(entry.skill)!, role: 'primary' as const }];
			const template = await createItemTemplate(tx, {
				courseId: course.id,
				answerType: entry.answerType,
				purpose: 'check',
				promptTemplateMd: entry.promptMd,
				checkerSpec: entry.checkerSpec,
				expectedSeconds: entry.expectedSeconds,
				status: 'approved',
				createdBy: 'user',
				skills
			});
			const item = await createItem(tx, {
				templateId: template.id,
				variantKey: entry.key,
				promptMd: entry.promptMd,
				checkerSpec: entry.checkerSpec,
				referenceSolutionMd: entry.referenceSolutionMd,
				choices: entry.choices ?? null,
				tests: entry.tests ?? null,
				source: 'manual',
				status: 'active',
				skills
			});
			itemIds.push(item.id);
		}
		return { course, itemIds };
	});
}
