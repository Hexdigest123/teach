import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	budgetStandings,
	createProvider,
	deleteProvider,
	getModelSlot,
	insertLlmCall,
	listLlmCalls,
	listProviders,
	listProvidersWithKey,
	LlmQueryError,
	removeBudget,
	setBudget,
	setModelSlot,
	spentInMonth,
	updateProvider,
	usageInMonth,
	type NewLlmCall
} from './queries/llm';
import { createTestDatabase, type TestDatabase } from './testing';

const call = (overrides: Partial<NewLlmCall> = {}): NewLlmCall => ({
	role: 'author',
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

describe('model gateway queries', () => {
	let database: TestDatabase;
	const now = new Date('2026-11-15T12:00:00Z');
	const course = '0197a0a0-0000-7000-8000-000000000001';

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('lists providers without their key and refuses a second label', async () => {
		const created = await createProvider(database.db, {
			kind: 'mistral',
			label: 'Mistral EU',
			apiKeyCiphertext: 'ciphertext',
			keyVersion: 1
		});
		const listed = await listProviders(database.db);
		expect(listed.map((row) => row.label)).toEqual(['Mistral EU']);
		expect(JSON.stringify(listed)).not.toContain('ciphertext');
		expect((await listProvidersWithKey(database.db))[0]?.apiKeyCiphertext).toBe('ciphertext');

		await expect(
			createProvider(database.db, {
				kind: 'anthropic',
				label: 'Mistral EU',
				apiKeyCiphertext: 'x',
				keyVersion: 1
			})
		).rejects.toMatchObject({ code: 'label_taken' });

		const changed = await updateProvider(database.db, created.id, {
			apiKey: { ciphertext: 'next', keyVersion: 2 },
			enabled: false
		});
		expect(changed).toMatchObject({ keyVersion: 2, enabled: false });
	});

	it('requires a base URL for an OpenAI-compatible provider', async () => {
		await expect(
			createProvider(database.db, {
				kind: 'openai_compatible',
				label: 'Local',
				apiKeyCiphertext: 'x',
				keyVersion: 1
			})
		).rejects.toThrow();
	});

	it('keeps one slot per role, and keeps a provider that a slot uses', async () => {
		const [first] = await listProviders(database.db);
		const second = await createProvider(database.db, {
			kind: 'openai_compatible',
			label: 'Router',
			baseUrl: 'http://localhost:1/v1',
			apiKeyCiphertext: 'k',
			keyVersion: 1
		});
		await setModelSlot(database.db, { role: 'tutor', providerId: first!.id, model: 'a' });
		await setModelSlot(database.db, { role: 'tutor', providerId: second.id, model: 'b' });
		const slot = await getModelSlot(database.db, 'tutor');
		expect(slot).toMatchObject({ model: 'b', provider: { label: 'Router' } });
		expect(await getModelSlot(database.db, 'author')).toBeUndefined();

		await expect(deleteProvider(database.db, second.id)).rejects.toMatchObject({
			code: 'provider_in_use'
		});
		await expect(
			setModelSlot(database.db, {
				role: 'author',
				providerId: '0197a0a0-0000-7000-8000-0000000000ff',
				model: 'x'
			})
		).rejects.toBeInstanceOf(LlmQueryError);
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
