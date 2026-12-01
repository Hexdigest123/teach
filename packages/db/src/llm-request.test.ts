import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	chargeLlmRequest,
	deleteOldLlmRequests,
	findLlmRequest,
	holdsLease,
	recordLlmRequests,
	releaseLease,
	renewLease,
	settleLlmRequests,
	takeLease,
	type NewLlmRequest
} from './queries/llm-request';
import { createTestDatabase, type TestDatabase } from './testing';

let database: TestDatabase;
beforeAll(async () => {
	database = await createTestDatabase();
}, 60_000);
afterAll(async () => {
	await database?.drop();
});

const pending = (hash: string, batchId: string): NewLlmRequest => ({
	hash,
	mode: 'batch',
	status: 'pending',
	batchId,
	response: null,
	errorCode: null,
	provider: 'mistral',
	model: 'mistral-large-latest',
	promptId: 'ingest.transcribe-page',
	charged: false
});
const answer = {
	schema_version: 1 as const,
	text: '{}',
	inputTokens: 3,
	outputTokens: 4,
	finishReason: 'stop' as const
};

describe('stored model requests', () => {
	it('settles only the rows that still belong to the batch, and charges an answer once', async () => {
		const { db } = database;
		await recordLlmRequests(db, [pending('h1', 'b1'), pending('h2', 'b1')]);
		// h2 was sent again in another batch meanwhile.
		await recordLlmRequests(db, [pending('h2', 'b2')]);
		await settleLlmRequests(db, 'b1', [
			{ hash: 'h1', response: answer },
			{ hash: 'h2', errorCode: 'batch_expired' }
		]);
		expect(await findLlmRequest(db, 'h1')).toMatchObject({ status: 'done', response: answer });
		expect(await findLlmRequest(db, 'h2')).toMatchObject({ status: 'pending', batchId: 'b2' });
		expect(await chargeLlmRequest(db, 'h1')).toBe(true);
		expect(await chargeLlmRequest(db, 'h1')).toBe(false);
	});

	it('removes old rows and keeps a pending one until its own limit', async () => {
		const { db } = database;
		await recordLlmRequests(db, [pending('old-done', 'b3'), pending('old-pending', 'b3')]);
		await settleLlmRequests(db, 'b3', [{ hash: 'old-done', response: answer }]);
		await db.execute(
			sql`update llm_request set updated_at = now() - interval '10 days' where hash like 'old-%'`
		);
		const now = Date.now();
		const removed = await deleteOldLlmRequests(db, {
			before: new Date(now - 7 * 86_400_000),
			pendingBefore: new Date(now - 14 * 86_400_000)
		});
		expect(removed).toBe(1);
		expect(await findLlmRequest(db, 'old-done')).toBeUndefined();
		expect(await findLlmRequest(db, 'old-pending')).toBeDefined();
	});
});

describe('leases', () => {
	it('is held by one holder at a time, taken over when it ran out, and released', async () => {
		const { db } = database;
		expect(await takeLease(db, 'draft:c1', 'run-a', 60_000)).toBe(true);
		expect(await takeLease(db, 'draft:c1', 'run-b', 60_000)).toBe(false);
		// The same holder takes it again: a job that runs again after its worker died.
		expect(await takeLease(db, 'draft:c1', 'run-a', 60_000)).toBe(true);
		expect(await renewLease(db, 'draft:c1', 'run-b', 60_000)).toBe(false);
		expect(await holdsLease(db, 'draft:c1', 'run-a')).toBe(true);
		await db.execute(sql`update lease set expires_at = now() - interval '1 second'`);
		expect(await holdsLease(db, 'draft:c1', 'run-a')).toBe(false);
		expect(await takeLease(db, 'draft:c1', 'run-b', 60_000)).toBe(true);
		await releaseLease(db, 'draft:c1', 'run-a');
		expect(await holdsLease(db, 'draft:c1', 'run-b')).toBe(true);
		await releaseLease(db, 'draft:c1', 'run-b');
		expect(await takeLease(db, 'draft:c1', 'run-c', 60_000)).toBe(true);
	});
});
