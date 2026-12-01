import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createCourse } from './queries/course';
import { addVerdict, createItem, createItemTemplate, createSkill } from './index';
import { forecastCourse } from './queries/game-view';
import { listReminderCandidates } from './queries/sharing';
import { rebuildStaleSkillStates, resolveAttemptAndUpdateState } from './queries/skill-state';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

/**
 * The forecast and the reminder query read `skill_state` across or past the reader that rebuilds
 * rows of another policy version: they rebuild first, and a forecast never falls back to another
 * policy.
 */
describe('skill states of another policy version', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let userId: string;
	let courseId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'stale@example.org' })
			.returning();
		userId = person!.id;
		const course = await createCourse(db, { ownerId: userId, title: 'Stale', policyVersion: 1 });
		courseId = course.id;
		const skill = await createSkill(db, { courseId, slug: 'bayes', name: 'Bayes' });
		const template = await createItemTemplate(db, {
			courseId,
			answerType: 'choice',
			promptTemplateMd: 'Question',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const item = await createItem(db, {
			templateId: template.id,
			variantKey: 'v0',
			promptMd: 'Question',
			expected: { schema_version: 1, correct: ['yes'] },
			checkerSpec: { schema_version: 1, primitive: 'key' },
			status: 'active'
		});
		const [row] = await db
			.insert(schema.attempt)
			.values({
				userId,
				courseId,
				itemId: item.id,
				mode: 'check',
				answer: { schema_version: 1, choice: 'yes' },
				modality: 'choice',
				confidence: 4,
				durationMs: 30_000,
				policyVersion: 1
			})
			.returning();
		await addVerdict(db, {
			attemptId: row!.id,
			source: 'key',
			outcome: 'correct',
			engineVersion: 'key-1'
		});
		await resolveAttemptAndUpdateState(db, row!.id);
	});
	afterAll(() => database.drop());

	const stored = async () =>
		(
			await db
				.select({ status: schema.skillState.status, version: schema.skillState.policyVersion })
				.from(schema.skillState)
				.where(eq(schema.skillState.courseId, courseId))
		).map((row) => [row.status, row.version]);
	const setPolicy = (version: number) =>
		db.update(schema.course).set({ policyVersion: version }).where(eq(schema.course.id, courseId));

	it('rebuilds before the forecast plans', async () => {
		expect(await stored()).toEqual([['consolidating', 1]]);
		await setPolicy(2);
		await forecastCourse(db, userId, courseId, new Date());
		expect(await stored()).toEqual([['provisional', 2]]);
	});

	it('rebuilds before the reminder query counts', async () => {
		await setPolicy(1);
		await listReminderCandidates(db, new Date());
		expect(await stored()).toEqual([['consolidating', 1]]);
		expect(await rebuildStaleSkillStates(db)).toBe(0);
	});
});
