import { isHttpError } from '@sveltejs/kit';
import { schema, setItemStatus, type Db } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawAnswer } from './raw-answers.ts';
import { loadStudyPage, startCheckSession, submitAnswer, type StudyDeps } from './service.ts';

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

describe('an item that is suspended after a session was planned', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let learner: { id: string };
	let courseId: string;
	let itemIds: string[];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		[learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const seeded = await seedM2Course(db, learner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is not served, cannot be answered, and the session goes on with the next task', async () => {
		const session = await startCheckSession(deps, learner, courseId);
		const planned = (session.plan as unknown as { itemIds: string[] }).itemIds;
		expect(planned.length).toBeGreaterThan(1);
		const first = await loadStudyPage(deps, learner, courseId, session.id);
		if (first.state !== 'session' || first.current === null) throw new Error('expected a task');
		const suspended = first.current.item.id;

		await setItemStatus(db, suspended, 'suspended');

		const after = await loadStudyPage(deps, learner, courseId, session.id);
		if (after.state !== 'session' || after.current === null) throw new Error('expected a task');
		expect(after.current.item.id).not.toBe(suspended);
		expect(planned).toContain(after.current.item.id);

		const index = itemIds.indexOf(suspended);
		expect(
			await status(
				submitAnswer(deps, learner, courseId, {
					sessionId: session.id,
					itemId: suspended,
					confidence: 3,
					answer: rawAnswer(m2Items[index].key)
				})
			)
		).toBe(409);
	});

	it('ends the session when nothing but suspended tasks is left', async () => {
		for (const id of itemIds) await setItemStatus(db, id, 'suspended');
		const page = await loadStudyPage(deps, learner, courseId, null);
		if (page.state !== 'session') throw new Error('expected the session');
		expect(page.current).toBeNull();
	});
});
