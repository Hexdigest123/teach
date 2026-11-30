import { createAttempt, listFeedback, schema, startStudySession, type JobRun } from '@teach/db';
import { m2Answers, m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { explainAttempt as definition } from '@teach/jobs';
import { createGateway, type ModelResponse } from '@teach/llm';
import { memoryStore, stubProvider } from '@teach/llm/testing';
import type { CheckResult, VerifierClient } from '@teach/verify';
import { checkAttempt } from '@teach/verify/attempt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { createProcessor } from '../process';
import { insertRun } from '../testing/support';
import { createExplainHandler } from './explain';

// The chain behind the verdict panel: an answer is checked, its verdict exists, the explanation
// job of the learner runs against a stub provider, writes the feedback row and tells the
// learner's channel. A real provider is OPEN (there is no key here).

const wrong: CheckResult = {
	verdict: 'incorrect',
	score: 0,
	reason: null,
	message: null,
	details: {},
	primitive: 'number',
	source: 'cas',
	engine: 'test-1',
	elapsed_ms: 1
};
const verifier: VerifierClient = {
	check: () => Promise.resolve(wrong),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

const reply = (value: unknown): ModelResponse => ({
	text: JSON.stringify(value),
	usage: { inputTokens: 100, outputTokens: 40 },
	finishReason: 'stop'
});

describe('the explanation after a checked answer', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is written for the attempt of the player and announced on the channel of the learner', async () => {
		const [learner] = await database.db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const { course, itemIds } = await seedM2Course(database.db, learner!.id);
		const session = await startStudySession(database.db, {
			userId: learner!.id,
			courseId: course.id,
			mode: 'check'
		});
		const attempt = await createAttempt(database.db, {
			userId: learner!.id,
			courseId: course.id,
			itemId: itemIds[m2Items.findIndex((item) => item.key === 'number-integer')]!,
			studySessionId: session.id,
			mode: 'check',
			modality: 'math',
			confidence: 3,
			answer: { schema_version: 1, value: m2Answers['number-integer']!.wrong }
		});
		const checked = await checkAttempt(database.db, { verifier }, attempt.id);
		expect(checked).toMatchObject({ kind: 'settled', attempt: { outcome: 'incorrect' } });

		const store = memoryStore({ slots: { explainer: {} } });
		const provider = stubProvider(() =>
			reply({
				misconceptionId: null,
				explanationMd: 'Multiplication comes before subtraction.',
				citations: []
			})
		);
		const gateway = createGateway({ store, adapterFor: () => provider });
		const events: { run: JobRun; type: string; data: unknown }[] = [];
		const run = createProcessor({
			db: database.db,
			definitions: { [definition.kind]: definition },
			handlers: { [definition.kind]: createExplainHandler({ gateway: () => gateway }) },
			log: silentLogger,
			publish: (row, type, data) => {
				events.push({ run: row, type, data });
				return Promise.resolve();
			}
		});
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id, userId: learner!.id }
		);
		await run({ data: { jobRunId: row.id }, attemptsMade: 0, opts: { attempts: 3 } });

		const [feedback] = await listFeedback(database.db, attempt.id);
		expect(feedback?.bodyMd).toBe('Multiplication comes before subtraction.');
		const done = events.find((event) => event.type === 'job.succeeded');
		expect(done?.run.userId).toBe(learner!.id);
		expect(done?.data).toMatchObject({ kind: 'explain.attempt', entityId: attempt.id });
	});
});
