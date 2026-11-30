import { findAttempt, listVerdicts, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { assessProofJob } from '@teach/jobs';
import { createGateway, type ModelResponse } from '@teach/llm';
import { memoryStore, stubProvider } from '@teach/llm/testing';
import { recordSelfAssessment, submitProof } from '@teach/proofs/store';
import { seedProofCourse } from '@teach/proofs/tasks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { createProcessor } from '../process';
import { insertRun } from '../testing/support';
import { createProofAssessHandler } from './proof-assess';

// One integration test: a free-text proof is submitted, the two independent assessments run
// through the worker against a stub provider, the learner assesses themself, and the outcome is
// read from the real database. A real provider is OPEN (there is no key here).

const proof = `Let a = 2k and b = 2m with whole numbers k and m.
Then a + b = 2k + 2m = 2(k + m), which is even.`;

const reply = (value: unknown): ModelResponse => ({
	text: JSON.stringify(value),
	usage: { inputTokens: 200, outputTokens: 60 },
	finishReason: 'stop'
});

const grading = (quotes: Record<string, string | null>) =>
	reply({
		criteria: Object.entries(quotes).map(([id, quote]) => ({ id, met: quote !== null, quote }))
	});

const honest = {
	setup: 'Let a = 2k and b = 2m',
	sum: 'a + b = 2k + 2m = 2(k + m)',
	conclude: 'which is even.'
};

describe('a free-text proof from submission to outcome', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is decided only when two assessments and the learner agree, and never on a made-up quote', async () => {
		const [learner] = await database.db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const { course, proofItemId } = await seedProofCourse(database.db, learner!.id);

		// The grader quotes the learner correctly. The validator invents a passage for one
		// criterion in the second run.
		let validatorInvents = false;
		const provider = stubProvider((request) => {
			if (request.model === 'validator-model' && validatorInvents) {
				return grading({ ...honest, sum: 'by induction the sum is even' });
			}
			return grading(honest);
		});
		const store = memoryStore({
			slots: { grader: { model: 'grader-model' }, validator: { model: 'validator-model' } }
		});
		const gateway = createGateway({ store, adapterFor: () => provider });
		const run = createProcessor({
			db: database.db,
			definitions: { [assessProofJob.kind]: assessProofJob },
			handlers: { [assessProofJob.kind]: createProofAssessHandler({ gateway: () => gateway }) },
			log: silentLogger,
			publish: () => Promise.resolve()
		});
		const assess = async (attemptId: string) => {
			for (const assessor of ['grader', 'validator'] as const) {
				const row = await insertRun(
					database,
					assessProofJob,
					{ attemptId, assessor },
					{ entityId: attemptId, userId: learner!.id }
				);
				await run({ data: { jobRunId: row.id }, attemptsMade: 0, opts: { attempts: 3 } });
			}
		};
		const submit = () =>
			submitProof(database.db, {
				userId: learner!.id,
				courseId: course.id,
				itemId: proofItemId,
				text: proof,
				confidence: 3
			});

		// Both assessments agree and quote verbatim; the learner agrees: correct, ai+self.
		const first = await submit();
		expect(first.needsAssessment).toBe(true);
		await assess(first.attemptId);
		expect((await findAttempt(database.db, first.attemptId))?.outcome).toBe('pending');
		expect((await listVerdicts(database.db, first.attemptId)).map((v) => v.source)).toEqual([
			'ai'
		]);
		await recordSelfAssessment(database.db, first.attemptId, ['setup', 'sum', 'conclude']);
		expect(await findAttempt(database.db, first.attemptId)).toMatchObject({
			outcome: 'correct',
			outcomeSource: 'ai+self'
		});

		// The validator's quote is not in the learner's text: its criterion is not awarded, the two
		// assessments disagree on pass or fail, the verdict is inconclusive, and agreement of the
		// learner with a pass changes nothing.
		validatorInvents = true;
		const second = await submit();
		await assess(second.attemptId);
		await recordSelfAssessment(database.db, second.attemptId, ['setup', 'sum', 'conclude']);
		const verdicts = await listVerdicts(database.db, second.attemptId);
		expect(verdicts.find((v) => v.source === 'ai')).toMatchObject({
			outcome: 'inconclusive',
			detail: { reason: 'disagreed' }
		});
		expect(await findAttempt(database.db, second.attemptId)).toMatchObject({
			outcome: 'inconclusive',
			outcomeSource: null
		});

		// Below the minimum length: zero by rule, no model call for it.
		const calls = provider.requests.length;
		const short = await submitProof(database.db, {
			userId: learner!.id,
			courseId: course.id,
			itemId: proofItemId,
			text: 'Obviously.'
		});
		expect(short.needsAssessment).toBe(false);
		await assess(short.attemptId);
		expect(provider.requests.length).toBe(calls);
		await recordSelfAssessment(database.db, short.attemptId, []);
		expect(await findAttempt(database.db, short.attemptId)).toMatchObject({
			outcome: 'incorrect',
			outcomeSource: 'ai+self'
		});
	});
});
