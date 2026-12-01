import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourse } from './queries/course';
import { findStudySession, startStudySession } from './queries/study-session';
import { moveSessionCursor, recordExplanation } from './queries/study';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

/** Self-explanations of an introduction are written atomically: answers at once all stay. */
describe('concurrent writes to an introduction plan', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let userId: string;
	let courseId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [person] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'plan@example.org' })
			.returning();
		userId = person!.id;
		courseId = (await createCourse(db, { ownerId: userId, title: 'Plans' })).id;
	});
	afterAll(() => database.drop());

	const introduction = () =>
		startStudySession(db, {
			userId,
			courseId,
			mode: 'introduce',
			plan: { schema_version: 1, steps: [], cursor: 0 }
		});
	const planOf = async (id: string) =>
		(await findStudySession(db, id))!.plan as unknown as {
			cursor: number;
			explained?: Record<string, Record<string, string>>;
		};

	it('keeps every step answered at the same moment, and the first choice of a step', async () => {
		const session = await introduction();
		const steps = Array.from({ length: 12 }, (_, step) => step);
		await Promise.all([
			...steps.map((step) => recordExplanation(db, session.id, 'item-a', step, `p${step}`)),
			...steps.map((step) => recordExplanation(db, session.id, 'item-b', step, `q${step}`)),
			moveSessionCursor(db, session.id, 0, 1)
		]);
		const plan = await planOf(session.id);
		expect(Object.keys(plan.explained?.['item-a'] ?? {})).toHaveLength(12);
		expect(Object.keys(plan.explained?.['item-b'] ?? {})).toHaveLength(12);
		expect(plan.cursor).toBe(1);

		expect(await recordExplanation(db, session.id, 'item-a', 3, 'other')).toBe('p3');
		expect((await planOf(session.id)).explained?.['item-a']?.['3']).toBe('p3');
	});

	it('moves the cursor once when two moves from the same step arrive at once', async () => {
		const session = await introduction();
		const moved = await Promise.all([
			moveSessionCursor(db, session.id, 0, 1),
			moveSessionCursor(db, session.id, 0, 1)
		]);
		expect(moved.filter(Boolean)).toHaveLength(1);
		expect((await planOf(session.id)).cursor).toBe(1);
	});
});
