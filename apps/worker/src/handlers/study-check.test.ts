import { createAttempt, findAttempt, listVerdicts, schema, startStudySession } from '@teach/db';
import { m2Answers, m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	VerifierUnavailableError,
	type CheckDeps,
	type CheckResult,
	type VerifierClient
} from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JobContext } from '../handler';
import { createStudyCheckHandler } from './study-check';

const correct: CheckResult = {
	verdict: 'correct',
	score: 1,
	reason: null,
	message: null,
	details: {},
	primitive: 'number',
	source: 'cas',
	engine: 'test-1',
	elapsed_ms: 1
};

const verifierThat = (check: VerifierClient['check']): CheckDeps => ({
	verifier: {
		check,
		health: () => Promise.reject(new Error('unused')),
		primitives: () => Promise.reject(new Error('unused'))
	}
});
const unreachable = () => Promise.reject(new VerifierUnavailableError('network', 'down'));

describe('the study.check handler', () => {
	let database: TestDatabase;
	let attemptId: string;
	let userId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		const [owner] = await database.db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		userId = owner!.id;
		const { course, itemIds } = await seedM2Course(database.db, userId);
		const session = await startStudySession(database.db, {
			userId,
			courseId: course.id,
			mode: 'check'
		});
		const index = m2Items.findIndex((item) => item.key === 'number-integer');
		const attempt = await createAttempt(database.db, {
			userId,
			courseId: course.id,
			itemId: itemIds[index]!,
			studySessionId: session.id,
			mode: 'check',
			modality: 'math',
			confidence: 3,
			answer: { schema_version: 1, value: m2Answers['number-integer']!.right }
		});
		attemptId = attempt.id;
	});
	afterAll(async () => {
		await database.drop();
	});

	const contextAt = (attempt: number): JobContext<{ attemptId: string }> => ({
		run: {} as never,
		input: { attemptId },
		attempt,
		db: database.db,
		progress: () => Promise.resolve(),
		commit: () => Promise.resolve(true)
	});

	it('leaves the attempt pending and asks for another try while the verifier is not reachable', async () => {
		const handler = createStudyCheckHandler(() => verifierThat(unreachable));
		await expect(handler(contextAt(1))).rejects.toThrow(/could not finish/);
		expect((await findAttempt(database.db, attemptId))?.outcome).toBe('pending');
		expect(await listVerdicts(database.db, attemptId)).toHaveLength(0);
	});

	it('writes an inconclusive verdict on the last try, never an incorrect one', async () => {
		const handler = createStudyCheckHandler(() => verifierThat(unreachable));
		await handler(contextAt(4));
		const attempt = await findAttempt(database.db, attemptId);
		expect(attempt?.outcome).toBe('inconclusive');
		const [verdict] = await listVerdicts(database.db, attemptId);
		expect(verdict?.outcome).toBe('inconclusive');
	});

	it('does nothing again for an attempt that has its outcome', async () => {
		let calls = 0;
		const handler = createStudyCheckHandler(() =>
			verifierThat(() => {
				calls += 1;
				return Promise.resolve(correct);
			})
		);
		await handler(contextAt(1));
		expect(calls).toBe(0);
		expect(await listVerdicts(database.db, attemptId)).toHaveLength(1);
	});
});

describe('the study.check handler with a verifier that answers', () => {
	let database: TestDatabase;
	let attemptId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		const [owner] = await database.db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner2@example.org' })
			.returning();
		const { course, itemIds } = await seedM2Course(database.db, owner!.id);
		const session = await startStudySession(database.db, {
			userId: owner!.id,
			courseId: course.id,
			mode: 'check'
		});
		const attempt = await createAttempt(database.db, {
			userId: owner!.id,
			courseId: course.id,
			itemId: itemIds[0]!,
			studySessionId: session.id,
			mode: 'check',
			modality: 'math',
			confidence: 4,
			answer: { schema_version: 1, value: 7 }
		});
		attemptId = attempt.id;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('writes the verdict of the check and resolves the attempt from it', async () => {
		const handler = createStudyCheckHandler(() => verifierThat(() => Promise.resolve(correct)));
		let committed = false;
		await handler({
			run: {} as never,
			input: { attemptId },
			attempt: 2,
			db: database.db,
			progress: () => Promise.resolve(),
			commit: () => {
				committed = true;
				return Promise.resolve(true);
			}
		});
		expect(committed).toBe(true);
		const attempt = await findAttempt(database.db, attemptId);
		expect(attempt).toMatchObject({ outcome: 'correct', outcomeSource: 'cas' });
		expect(await listVerdicts(database.db, attemptId)).toHaveLength(1);
	});
});
