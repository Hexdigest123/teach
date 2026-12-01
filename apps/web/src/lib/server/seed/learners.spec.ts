import { getGameState, listServerItems, schema, setItemStatus, type Db } from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toCheckerAnswer } from '../study/answer.ts';
import { SeedRefused, answerFor, random, simulateLearners } from './learners.ts';

const verifier: VerifierClient = {
	check(spec, answer) {
		const right =
			JSON.stringify((spec as { expected?: unknown }).expected) === JSON.stringify(answer);
		const result: CheckResult = {
			verdict: right ? 'correct' : 'incorrect',
			score: right ? 1 : 0,
			reason: null,
			message: null,
			details: {},
			primitive: spec.primitive,
			source: 'cas',
			engine: 'fake-1',
			elapsed_ms: 1
		};
		return Promise.resolve(result);
	},
	health: () => Promise.reject(new VerifierUnavailableError('network', 'down')),
	primitives: () => Promise.reject(new Error('unused'))
};

describe('simulated learners', () => {
	let database: TestDatabase;
	let db: Db;
	let courseId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		courseId = (await seedM2Course(db, owner.id)).course.id;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('answer an item the way the browser sends it, right or wrong', async () => {
		const pick = random(7);
		let checked = 0;
		for (const item of await listServerItems(db, courseId)) {
			const primitive = (item.key.checkerSpec as { primitive: string }).primitive;
			if (!['choice', 'ordering', 'gaps', 'number', 'expression'].includes(primitive)) continue;
			const expected = (item.key.checkerSpec as { expected?: unknown }).expected;
			const right = answerFor(item, true, pick);
			const wrong = answerFor(item, false, pick);
			if (!('answer' in right) || !('answer' in wrong)) continue;
			expect(toCheckerAnswer(item, right.answer)).toEqual(expected);
			expect(toCheckerAnswer(item, wrong.answer)).not.toEqual(expected);
			checked += 1;
		}
		expect(checked).toBeGreaterThanOrEqual(5);
	});

	it('study through the services and leave their history on past days, rebuilt', async () => {
		const now = new Date();
		const report = await simulateLearners(
			{
				db,
				check: { verifier },
				enqueueCheck: () => Promise.resolve(),
				enqueueExplanation: () => Promise.resolve()
			},
			{
				courseId,
				personas: [
					{
						name: 'Test Seed',
						email: 'test.seed@example.test',
						ability: 0.8,
						diligence: 1,
						dailyMinutes: 20,
						extraPractice: 1,
						curiosity: 1,
						startDaysAgo: 3,
						hourUtc: 6,
						board: true
					}
				],
				examInDays: 14,
				seed: 3,
				now
			}
		);
		const [learner] = report.learners;
		expect(learner.answers).toBeGreaterThan(0);

		const attempts = (
			await db.query.attempt.findMany({ where: (row, { eq }) => eq(row.userId, learner.id) })
		).map((row) => ({ at: row.submittedAt }));
		expect(attempts).toHaveLength(learner.answers);
		const first =
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 3 * 86_400_000;
		for (const { at } of attempts) {
			expect(at.getTime()).toBeGreaterThanOrEqual(first);
			expect(at.getTime()).toBeLessThan(now.getTime());
		}
		// More than one day has answers: the history is spread over the simulated days.
		expect(new Set(attempts.map(({ at }) => at.toISOString().slice(0, 10))).size).toBeGreaterThan(
			1
		);
		const states = await db.query.skillState.findMany({
			where: (row, { eq }) => eq(row.userId, learner.id)
		});
		expect(states.length).toBeGreaterThan(0);
		expect((await getGameState(db, learner.id))?.xpTotal).toBeGreaterThan(0);
	});

	it('refuse a course without a task to study, and add nobody to it', async () => {
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Empty', email: 'empty@example.org' })
			.returning();
		const empty = await seedM2Course(db, owner.id);
		for (const item of await listServerItems(db, empty.course.id, { includeHeldout: true })) {
			await setItemStatus(db, item.id, 'suspended');
		}
		const run = simulateLearners(
			{
				db,
				check: { verifier },
				enqueueCheck: () => Promise.resolve(),
				enqueueExplanation: () => Promise.resolve()
			},
			{ courseId: empty.course.id, personas: [], examInDays: 14, seed: 1 }
		);
		await expect(run).rejects.toBeInstanceOf(SeedRefused);
		const members = await db.query.courseMember.findMany({
			where: (row, { eq }) => eq(row.courseId, empty.course.id)
		});
		expect(members).toHaveLength(1);
	});
});
