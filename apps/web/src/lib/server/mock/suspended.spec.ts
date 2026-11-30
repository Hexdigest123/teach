import { addCourseMember, schema, setItemStatus, type Db } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExam, loadMockExam, startSitting, submitSitting, type MockDeps } from './service.ts';

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

describe('a task of a mock exam that is suspended after the exam was built', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: MockDeps;
	let owner: { id: string };
	let learner: { id: string };
	let courseId: string;
	let examId: string;
	let partItemIds: string[];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const user = async (name: string) =>
			(
				await db
					.insert(schema.user)
					.values({ name, email: `${name.toLowerCase()}@example.org` })
					.returning()
			)[0];
		owner = await user('Owner');
		learner = await user('Learner');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		await addCourseMember(db, courseId, learner.id, 'learner');
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			now: () => new Date(Date.UTC(2026, 5, 1, 9, 0, 0))
		};
		const at = (key: string) => seeded.itemIds[m2Items.findIndex((item) => item.key === key)];
		const exam = await createExam(deps, owner, courseId, {
			title: 'Exam',
			durationMinutes: 30,
			parts: [
				{ itemId: at('number-integer'), points: 4 },
				{ itemId: at('choice-primes'), points: 3 }
			]
		});
		examId = exam.id;
		const parts = await db.select().from(schema.mockExamPart);
		partItemIds = parts.filter((part) => part.mockExamId === examId).map((part) => part.itemId);
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is left out of the sitting, and the person may give points for it afterwards', async () => {
		await setItemStatus(db, partItemIds[0], 'suspended');
		await startSitting(deps, learner, courseId, examId);
		const page = await loadMockExam(deps, learner, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		expect(page.parts).toHaveLength(1);

		await submitSitting(deps, learner, courseId, examId);
		const result = await loadMockExam(deps, learner, courseId, examId);
		if (result.state !== 'result') throw new Error('expected a result');
		const waiting = result.parts.filter((part) => part.outcome === 'inconclusive');
		expect(waiting).toHaveLength(1);
		expect(waiting[0]).toMatchObject({ selfAssessable: true, awarded: null });
	});
});
