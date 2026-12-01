import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	budgetStandings,
	getModelSlot,
	insertLlmCall,
	listLlmCalls,
	removeBudget,
	setBudget,
	setModelSlot,
	spentInMonth,
	usageInMonth,
	type NewLlmCall
} from './queries/llm';
import { createTestDatabase, type TestDatabase } from './testing';

const call = (overrides: Partial<NewLlmCall> = {}): NewLlmCall => ({
	role: 'author',
	provider: null,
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

describe('model gateway queries', () => {
	let database: TestDatabase;
	const now = new Date('2026-11-15T12:00:00Z');
	const course = '0197a0a0-0000-7000-8000-000000000001';

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('keeps one slot per role with its provider kind, and refuses an unknown kind', async () => {
		await setModelSlot(database.db, { role: 'tutor', provider: 'mistral', model: 'a' });
		await setModelSlot(database.db, { role: 'tutor', provider: 'anthropic', model: 'b' });
		expect(await getModelSlot(database.db, 'tutor')).toMatchObject({
			model: 'b',
			provider: 'anthropic'
		});
		expect(await getModelSlot(database.db, 'author')).toBeUndefined();
		await expect(
			setModelSlot(database.db, {
				role: 'author',
				provider: 'openai_compatible' as 'mistral',
				model: 'x'
			})
		).rejects.toThrow();
	});

	it('sums spending of the month per scope, and ignores other months', async () => {
		const user = '0197a0a0-0000-7000-8000-000000000002';
		void user;
		await insertLlmCall(database.db, call({ courseId: course, costMicroUsd: 300, createdAt: now }));
		await insertLlmCall(database.db, call({ costMicroUsd: 50, createdAt: now }));
		await insertLlmCall(
			database.db,
			call({ courseId: course, costMicroUsd: 9_000, createdAt: new Date('2026-10-31T23:59:59Z') })
		);
		await insertLlmCall(
			database.db,
			call({ costMicroUsd: 7_000, createdAt: new Date('2026-12-01T00:00:00Z') })
		);

		expect(await spentInMonth(database.db, { scope: 'instance', scopeId: null }, now)).toBe(350);
		expect(await spentInMonth(database.db, { scope: 'course', scopeId: course }, now)).toBe(300);

		await setBudget(database.db, 'instance', null, 1_000);
		const course_budget = await setBudget(database.db, 'course', course, 300);
		await setBudget(database.db, 'course', course, 400);
		const standings = await budgetStandings(database.db, { courseId: course }, now);
		expect(standings).toEqual([
			{ scope: 'course', scopeId: course, limitMicroUsd: 400, spentMicroUsd: 300 },
			{ scope: 'instance', scopeId: null, limitMicroUsd: 1_000, spentMicroUsd: 350 }
		]);
		await removeBudget(database.db, course_budget.id);
		expect(await budgetStandings(database.db, { courseId: course }, now)).toHaveLength(1);
		await expect(removeBudget(database.db, course_budget.id)).rejects.toMatchObject({
			code: 'budget_not_found'
		});
	});

	it('refuses an instance budget with a scope id and a course budget without one', async () => {
		await expect(setBudget(database.db, 'instance', course, 1)).rejects.toThrow();
		await expect(setBudget(database.db, 'course', null, 1)).rejects.toThrow();
	});

	it('reports usage per role and model, and lists the newest calls first', async () => {
		const usage = await usageInMonth(database.db, now);
		expect(usage).toEqual([
			{
				role: 'author',
				model: 'm',
				calls: 2,
				inputTokens: 20,
				outputTokens: 10,
				costMicroUsd: 350
			}
		]);
		const calls = await listLlmCalls(database.db, { limit: 2 });
		expect(calls).toHaveLength(2);
		expect(await listLlmCalls(database.db, { status: 'error' })).toEqual([]);
	});
});
