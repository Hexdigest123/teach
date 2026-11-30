import type { Executor } from './client';
import { createAttempt } from './queries/attempt';
import { createCourse } from './queries/course';
import { createItem } from './queries/item';
import { createItemTemplate } from './queries/item-template';
import { createSkill } from './queries/skill';
import * as schema from './schema';

let counter = 0;

/**
 * A learner who answered one item of a course, for tests of the code that comes after a verdict.
 * `params` is stored on the item; `verdict` adds a verdict of the key when given.
 */
export async function createAttemptFixture(
	db: Executor,
	options: { params?: Record<string, unknown>; verdict?: 'correct' | 'incorrect' | null } = {}
) {
	counter += 1;
	const [learner] = await db
		.insert(schema.user)
		.values({ name: 'Learner', email: `learner${Date.now()}x${counter}@example.org` })
		.returning();
	if (!learner) throw new Error('the learner was not created');
	const course = await createCourse(db, { ownerId: learner.id, title: 'Linear algebra' });
	const skill = await createSkill(db, {
		courseId: course.id,
		slug: 'diagonalisable',
		name: 'Decide whether a matrix is diagonalisable'
	});
	const template = await createItemTemplate(db, {
		courseId: course.id,
		answerType: 'choice',
		promptTemplateMd: 'Is the matrix diagonalisable?',
		skills: [{ skillId: skill.id, role: 'primary' }]
	});
	const item = await createItem(db, {
		templateId: template.id,
		variantKey: `v${counter}`,
		promptMd: 'Is the matrix diagonalisable?',
		params: { schema_version: 1, ...options.params },
		expected: { schema_version: 1, correct: ['yes'] },
		referenceSolutionMd: 'Yes: it has three distinct eigenvalues.',
		checkerSpec: { schema_version: 1, primitive: 'key' },
		choices: {
			schema_version: 1,
			options: [
				{ id: 'yes', text_md: 'Yes' },
				{ id: 'no', text_md: 'No' }
			]
		}
	});
	const attempt = await createAttempt(db, {
		userId: learner.id,
		courseId: course.id,
		itemId: item.id,
		mode: 'practice',
		answer: { schema_version: 1, choice: ['no'] },
		modality: 'choice'
	});
	if (options.verdict) {
		await db.insert(schema.verdict).values({
			attemptId: attempt.id,
			source: 'key',
			outcome: options.verdict,
			engineVersion: 'test'
		});
	}
	return { learner, course, item, attempt };
}
