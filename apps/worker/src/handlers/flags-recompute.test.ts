import {
	addVerdict,
	createAttempt,
	createCourse,
	createItem,
	createItemTemplate,
	createSkill,
	listSkillStates,
	resolveAttemptAndUpdateState,
	schema
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobContext } from '../handler';
import { flagsRecomputeHandler } from './flags-recompute';

describe('the flags.recompute handler', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('rebuilds the state of the learner from the corrected log, and again without change', async () => {
		const db = database.db;
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const course = await createCourse(db, { ownerId: learner!.id, title: 'Course' });
		const skill = await createSkill(db, { courseId: course.id, slug: 's', name: 'S' });
		const template = await createItemTemplate(db, {
			courseId: course.id,
			answerType: 'choice',
			promptTemplateMd: 'Q',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const item = await createItem(db, {
			templateId: template.id,
			variantKey: 'v',
			promptMd: 'Q',
			checkerSpec: { schema_version: 1, primitive: 'choice' },
			status: 'active'
		});
		const attempt = await createAttempt(db, {
			userId: learner!.id,
			courseId: course.id,
			itemId: item.id,
			mode: 'check',
			confidence: 3,
			answer: { schema_version: 1, choice: ['a'] },
			modality: 'choice'
		});
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'key',
			outcome: 'incorrect',
			engineVersion: 'key-1'
		});
		await resolveAttemptAndUpdateState(db, attempt.id);
		const wrong = await listSkillStates(db, learner!.id, course.id);

		// The verdict is corrected behind the state's back, as the appeal does inside its own transaction.
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'key',
			outcome: 'correct',
			engineVersion: 'appeal-1'
		});
		await db.execute(`select set_config('teach.attempt_correction', 'on', false)`);
		await db
			.update(schema.attempt)
			.set({ outcome: 'correct', outcomeSource: 'key' })
			.where(eq(schema.attempt.id, attempt.id));

		const context = {
			db,
			input: { courseId: course.id, userId: learner!.id, flagId: crypto.randomUUID() },
			commit: () => Promise.resolve(true)
		} as unknown as JobContext<{ courseId: string; userId: string; flagId: string }>;
		await flagsRecomputeHandler(context);
		const fixed = await listSkillStates(db, learner!.id, course.id);
		expect(fixed[0]!.counters).not.toEqual(wrong[0]!.counters);
		await flagsRecomputeHandler(context);
		const plain = (rows: Awaited<ReturnType<typeof listSkillStates>>) =>
			rows.map((row) => ({ ...row, updatedAt: null }));
		expect(plain(await listSkillStates(db, learner!.id, course.id))).toEqual(plain(fixed));
	});
});
