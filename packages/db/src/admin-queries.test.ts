import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttemptFixture } from './fixtures';
import {
	listBudgetRefusals,
	spendingByScope,
	usageByDay,
	usageByScope
} from './queries/admin-usage';
import { findExplanationInput, insertExplanationOnce } from './queries/explain';
import { listJobKinds, queryJobTable } from './queries/job-list';
import { insertJobRun, markJobRunFailed } from './queries/job-run';
import { insertLlmCall, type NewLlmCall } from './queries/llm';
import { listFeedback } from './queries/attempt';
import { createTestDatabase, type TestDatabase } from './testing';

const call = (overrides: Partial<NewLlmCall> = {}): NewLlmCall => ({
	role: 'explainer',
	providerId: null,
	model: 'm',
	promptId: 'p',
	promptVersion: 1,
	inputTokens: 10,
	outputTokens: 5,
	costMicroUsd: 100,
	latencyMs: 20,
	repairRounds: 0,
	status: 'ok',
	...overrides
});

describe('queries of the admin screens', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('sums usage by day and role, and counts the calls that did not succeed', async () => {
		const { db } = database;
		await insertLlmCall(db, call({ createdAt: new Date('2026-11-10T08:00:00Z') }));
		await insertLlmCall(
			db,
			call({ createdAt: new Date('2026-11-10T23:59:00Z'), costMicroUsd: 50 })
		);
		await insertLlmCall(
			db,
			call({ createdAt: new Date('2026-11-10T09:00:00Z'), status: 'error', costMicroUsd: 0 })
		);
		await insertLlmCall(db, call({ createdAt: new Date('2026-11-11T00:00:00Z'), role: 'author' }));
		const rows = await usageByDay(db, {
			from: new Date('2026-11-01T00:00:00Z'),
			to: new Date('2026-12-01T00:00:00Z')
		});
		const tenth = rows.find((row) => row.day === '2026-11-10' && row.role === 'explainer');
		expect(tenth).toMatchObject({ calls: 3, failedCalls: 1, costMicroUsd: 150, inputTokens: 30 });
		expect(rows[0]?.day).toBe('2026-11-11');
		const none = await usageByDay(db, {
			from: new Date('2027-01-01T00:00:00Z'),
			to: new Date('2027-02-01T00:00:00Z')
		});
		expect(none).toEqual([]);
	});

	it('lists the calls a budget stopped and the spending per person', async () => {
		const { db } = database;
		const { learner } = await createAttemptFixture(db);
		await insertLlmCall(
			db,
			call({
				status: 'budget_reached',
				errorCode: 'budget_user',
				userId: learner.id,
				costMicroUsd: 0
			})
		);
		await insertLlmCall(db, call({ userId: learner.id, costMicroUsd: 700 }));
		const refusals = await listBudgetRefusals(db);
		expect(refusals[0]).toMatchObject({ errorCode: 'budget_user', userId: learner.id });
		expect(refusals[0]?.userLabel).toBe('Learner');
		const spending = await spendingByScope(db, {
			from: new Date(Date.now() - 3_600_000),
			to: new Date(Date.now() + 3_600_000)
		});
		expect(spending).toContainEqual({ scope: 'user', scopeId: learner.id, costMicroUsd: 700 });
	});

	it('sums a month per person and per course, the dearest first', async () => {
		const { db } = database;
		const first = await createAttemptFixture(db);
		const second = await createAttemptFixture(db);
		const at = new Date('2026-06-10T10:00:00Z');
		const row = (overrides: Partial<NewLlmCall>) =>
			insertLlmCall(db, call({ createdAt: at, ...overrides }));
		await row({ userId: first.learner.id, courseId: first.course.id, costMicroUsd: 100 });
		await row({ userId: first.learner.id, courseId: first.course.id, costMicroUsd: 50 });
		await row({ userId: second.learner.id, courseId: second.course.id, costMicroUsd: 900 });
		await row({ costMicroUsd: 7 });
		const range = { from: new Date('2026-06-01T00:00:00Z'), to: new Date('2026-07-01T00:00:00Z') };
		const people = await usageByScope(db, 'user', range);
		expect(people.map((entry) => [entry.scopeId, entry.calls, entry.costMicroUsd])).toEqual([
			[second.learner.id, 1, 900],
			[first.learner.id, 2, 150]
		]);
		expect(people[0]?.label).toBe('Learner');
		const courses = await usageByScope(db, 'course', range);
		expect(courses.map((entry) => entry.label)).toEqual(['Linear algebra', 'Linear algebra']);
		expect(courses[0]?.costMicroUsd).toBe(900);
		expect(
			await usageByScope(db, 'user', { from: range.to, to: new Date('2026-08-01T00:00:00Z') })
		).toEqual([]);
	});

	it('pages, searches, filters and orders job runs without their input', async () => {
		const { db } = database;
		for (let index = 0; index < 5; index += 1) {
			await insertJobRun(db, {
				kind: index % 2 === 0 ? 'system.selftest' : 'explain.attempt',
				queue: 'schedule',
				entityType: 'system',
				entityId: `e${index}`,
				inputHash: `h${index}`,
				input: { schema_version: 1, token: 'do-not-list' }
			});
		}
		const first = await queryJobTable(db, { pageSize: 2 });
		expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
		expect(first.items).toHaveLength(2);
		expect(JSON.stringify(first)).not.toContain('do-not-list');
		const second = await queryJobTable(db, { pageSize: 2, page: 2 });
		const third = await queryJobTable(db, { pageSize: 2, page: 9 });
		expect(third.page).toBe(3);
		const ids = [...first.items, ...second.items, ...third.items].map((row) => row.id);
		expect(new Set(ids).size).toBe(5);
		expect(await listJobKinds(db)).toEqual(['explain.attempt', 'system.selftest']);

		const some = first.items[0];
		if (!some) throw new Error('no run');
		await markJobRunFailed(db, some.id, 'boom happened');
		const failed = await queryJobTable(db, { status: 'failed' });
		expect(failed.items.map((row) => row.id)).toEqual([some.id]);
		expect((await queryJobTable(db, { search: 'BOOM' })).total).toBe(1);
		expect((await queryJobTable(db, { kind: 'explain.attempt' })).total).toBe(2);
		const byKind = await queryJobTable(db, { sort: 'kind', direction: 'asc' });
		expect(byKind.items[0]?.kind).toBe('explain.attempt');
	});

	it('reads what the explainer needs and writes the explanation once', async () => {
		const { db } = database;
		const { attempt } = await createAttemptFixture(db, { verdict: 'incorrect' });
		const found = await findExplanationInput(db, attempt.id);
		expect(found?.verdicts).toHaveLength(1);
		expect(found?.item.referenceSolutionMd).toContain('eigenvalues');
		expect(await findExplanationInput(db, '0197a0a0-0000-7000-8000-0000000000ff')).toBeUndefined();

		const write = (body: string) =>
			db.transaction((tx) =>
				insertExplanationOnce(tx, {
					attemptId: attempt.id,
					bodyMd: body,
					model: 'm',
					promptVersion: 'explain.attempt@1',
					misconceptionId: null
				})
			);
		expect(await write('first')).toBe(true);
		expect(await write('second')).toBe(false);
		const rows = await listFeedback(db, attempt.id);
		expect(rows.map((row) => row.bodyMd)).toEqual(['first']);
	});
});
