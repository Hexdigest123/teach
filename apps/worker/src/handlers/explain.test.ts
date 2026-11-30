import { listFeedback, schema } from '@teach/db';
import { eq } from 'drizzle-orm';
import { createAttemptFixture } from '@teach/db/fixtures';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { explainAttempt as definition } from '@teach/jobs';
import { createGateway } from '@teach/llm';
import { memoryStore, stubProvider } from '@teach/llm/testing';
import type { ModelResponse } from '@teach/llm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from '../log';
import { createProcessor, type JobLike } from '../process';
import { insertRun } from '../testing/support';
import { createExplainHandler, explanationPromptVersion } from './explain';
import { candidatesOf } from './explain-candidates';

let database: TestDatabase;
beforeAll(async () => {
	database = await createTestDatabase();
});
afterAll(async () => {
	await database.drop();
});

const reply = (value: unknown): ModelResponse => ({
	text: JSON.stringify(value),
	usage: { inputTokens: 200, outputTokens: 80 },
	finishReason: 'stop'
});

const id = (n: number) => `0197a0a0-0000-7000-8000-${String(n).padStart(12, '0')}`;
const misconceptions = (count: number) =>
	Array.from({ length: count }, (_, index) => ({
		id: id(index + 1),
		label: `Misconception ${index + 1}`,
		description: 'A wrong belief'
	}));

function setup(script: Parameters<typeof stubProvider>[0], slots = { explainer: {} }) {
	const store = memoryStore({ slots });
	const provider = stubProvider(script);
	const gateway = createGateway({ store, adapterFor: () => provider });
	const handler = createExplainHandler({ gateway: () => gateway });
	const run = createProcessor({
		db: database.db,
		definitions: { [definition.kind]: definition },
		handlers: { [definition.kind]: handler },
		log: silentLogger,
		publish: () => Promise.resolve()
	});
	return { store, provider, run };
}

const jobFor = (jobRunId: string, attemptsMade = 0): JobLike => ({
	data: { jobRunId },
	attemptsMade,
	opts: { attempts: 3 }
});

describe('the explanation job', () => {
	it('stores the explanation and the misconception chosen from the candidates of the item', async () => {
		const { attempt, learner } = await createAttemptFixture(database.db, {
			verdict: 'incorrect',
			params: { misconceptions: misconceptions(3) }
		});
		const { run, provider, store } = setup(() =>
			reply({
				misconceptionId: id(2),
				explanationMd: 'The eigenvalues are distinct.',
				citations: []
			})
		);
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id, userId: learner.id }
		);
		await run(jobFor(row.id));

		const [feedback] = await listFeedback(database.db, attempt.id);
		expect(feedback).toMatchObject({
			bodyMd: 'The eigenvalues are distinct.',
			misconceptionId: id(2),
			promptVersion: explanationPromptVersion,
			model: 'stub-model'
		});
		// The call is a model call of the explainer slot, logged with the attempt it belongs to.
		expect(store.calls[0]).toMatchObject({
			role: 'explainer',
			entityKind: 'attempt',
			entityId: attempt.id,
			userId: learner.id,
			status: 'ok'
		});
		const sent = JSON.stringify(provider.requests[0]);
		expect(sent).toContain('Language: English');
		expect(sent).toContain(id(1));
		// No identity goes to the provider.
		expect(sent).not.toContain('Learner');
		expect(sent).not.toContain('example.org');
	});

	it('offers at most five candidates and treats an id outside them as no match', async () => {
		const { attempt } = await createAttemptFixture(database.db, {
			verdict: 'incorrect',
			params: { misconceptions: misconceptions(8) }
		});
		const { run, provider } = setup(() =>
			// The model picks the sixth, which was never offered.
			reply({ misconceptionId: id(6), explanationMd: 'Check the eigenvalues.', citations: [] })
		);
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id },
			{ entityId: attempt.id }
		);
		await run(jobFor(row.id));

		const sent = JSON.stringify(provider.requests[0]);
		expect(sent).toContain(id(5));
		expect(sent).not.toContain(id(6));
		const [feedback] = await listFeedback(database.db, attempt.id);
		expect(feedback?.misconceptionId).toBeNull();
	});

	it('is idempotent: the same job twice, and a second job for the same attempt, write one row', async () => {
		const { attempt } = await createAttemptFixture(database.db, { verdict: 'incorrect' });
		const { run, provider } = setup(() =>
			reply({ misconceptionId: null, explanationMd: 'Once.', citations: [] })
		);
		const first = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id, locale: 'de' },
			{ entityId: attempt.id }
		);
		await run(jobFor(first.id));
		// BullMQ delivering the finished job again.
		await run(jobFor(first.id));
		// Another row for the same attempt, as a different input hash makes one.
		const second = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id }
		);
		await run(jobFor(second.id));

		expect(await listFeedback(database.db, attempt.id)).toHaveLength(1);
		expect(provider.requests).toHaveLength(1);
	});

	it('writes nothing and calls no model while the attempt has no verdict', async () => {
		const { attempt } = await createAttemptFixture(database.db, { verdict: null });
		const { run, provider } = setup(() =>
			reply({ misconceptionId: null, explanationMd: 'Too early.', citations: [] })
		);
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id },
			{ entityId: attempt.id }
		);
		await expect(run(jobFor(row.id))).rejects.toThrow('no_verdict');
		expect(provider.requests).toHaveLength(0);
		expect(await listFeedback(database.db, attempt.id)).toHaveLength(0);
	});

	it('fails with the reason when the slot is not set, and writes nothing', async () => {
		const { attempt } = await createAttemptFixture(database.db, { verdict: 'incorrect' });
		const { run } = setup(
			() => reply({ misconceptionId: null, explanationMd: 'x', citations: [] }),
			{} as { explainer: object }
		);
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id },
			{ entityId: attempt.id }
		);
		await expect(run(jobFor(row.id, 2))).rejects.toThrow('explainer_slot_unconfigured');
		expect(await listFeedback(database.db, attempt.id)).toHaveLength(0);
	});
});

describe('the candidates of an item', () => {
	it('keep five at most, drop malformed and repeated entries and tolerate anything else', () => {
		expect(candidatesOf(undefined)).toEqual([]);
		expect(candidatesOf({ misconceptions: 'x' })).toEqual([]);
		const list = [
			...misconceptions(2),
			{ id: 'not-a-uuid', label: 'x' },
			{ id: id(1), label: 'duplicate' },
			{ id: id(9), label: '   ' },
			...misconceptions(9).slice(2)
		];
		const found = candidatesOf({ misconceptions: list });
		expect(found).toHaveLength(5);
		expect(found.map((c) => c.id)).toEqual([id(1), id(2), id(3), id(4), id(5)]);
	});
});

describe('the citations of an explanation', () => {
	it('cites the passages the skill was drawn from, drops an invented id, and links the sentence', async () => {
		const { attempt, learner, course, item } = await createAttemptFixture(database.db, {
			verdict: 'incorrect'
		});
		const skillId = item.skillIds[0]!;
		const [document] = await database.db
			.insert(schema.sourceDocument)
			.values({
				courseId: course.id,
				kind: 'lecture',
				filename: 'lecture-3.pdf',
				mime: 'application/pdf',
				bytes: 10,
				sha256: 'a'.repeat(64),
				storageKey: 'k'
			})
			.returning();
		const [chunk] = await database.db
			.insert(schema.sourceChunk)
			.values({
				documentId: document!.id,
				courseId: course.id,
				ordinal: 1,
				pageFrom: 7,
				pageTo: 8,
				kind: 'theorem',
				contentMd: 'A matrix with $n$ distinct eigenvalues is diagonalisable.',
				contentHash: 'h'
			})
			.returning();
		await database.db
			.update(schema.skill)
			.set({ origin: { schema_version: 1, chunk_ids: [chunk!.id] } })
			.where(eq(schema.skill.id, skillId));

		const text = 'Three distinct eigenvalues are enough. Check the multiplicities otherwise.';
		const { run, provider } = setup(() =>
			reply({
				misconceptionId: null,
				explanationMd: text,
				citations: [
					{ passageId: chunk!.id, sentence: 'Three distinct eigenvalues are enough.' },
					{ passageId: id(99), sentence: 'An invented passage.' }
				]
			})
		);
		const row = await insertRun(
			database,
			definition,
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id, userId: learner.id }
		);
		await run(jobFor(row.id));

		// The passage was offered to the model with its id and where it is from.
		const sent = JSON.stringify(provider.requests[0]);
		expect(sent).toContain(chunk!.id);
		expect(sent).toContain('lecture-3.pdf, pp. 7-8');
		expect(sent).toContain('distinct eigenvalues is diagonalisable');

		const [feedback] = await listFeedback(database.db, attempt.id);
		expect(feedback!.citations).toEqual({
			schema_version: 1,
			items: [{ passage_id: chunk!.id, sentence: 'Three distinct eigenvalues are enough.' }]
		});
	});
});
