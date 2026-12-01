import { error, isHttpError } from '@sveltejs/kit';
import { listAuditEntries, listLlmCalls, listModelSlots, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	createModelsDevSource,
	parseFacts,
	type DiscoveryServices,
	type ProviderKeys
} from '@teach/llm';
import { modelsDevExcerpt, startMockProvider, type MockProvider } from '@teach/llm/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as slotsRoute from '../../../routes/admin/slots/+page.server.ts';
import type { SessionUser } from '../auth/types.ts';
import type { LlmAdminDeps, LlmAdminEvent } from './llm-shared.ts';
import { discoverSlotAction, loadSlots, saveSlotAction } from './slots.ts';

// Model discovery for the two fixed providers, against local mock servers for their model lists
// and a recorded excerpt of models.dev. The keys come from the environment. The last test is the
// integration test of the package: discovery and saving through the admin handlers for Mistral
// and Anthropic, the fallback when the Anthropic key is gone, and a call log that none of it
// touches.

const apiKey = 'sk-mistral-0123456789abcdef-LAST';
const anthropicKey = 'sk-ant-0123456789abcdef-LAST';
const publicResolver = () => Promise.resolve(['93.184.216.34']);

const mistralList = {
	object: 'list',
	data: [
		{
			id: 'mistral-large-4',
			object: 'model',
			max_context_length: 1048576,
			capabilities: {
				completion_chat: true,
				function_calling: true,
				vision: true,
				embedding: false
			}
		},
		{
			id: 'mistral-small-2603',
			object: 'model',
			max_context_length: 262144,
			capabilities: {
				completion_chat: true,
				function_calling: true,
				vision: true,
				embedding: false
			}
		}
	]
};

describe('model discovery for the fixed providers', () => {
	let database: TestDatabase;
	let admin: SessionUser;
	let member: SessionUser;
	let mock: MockProvider;
	let anthropic: MockProvider;
	let fresh = true;
	/** The addresses models.dev was asked for, and what the request carried. */
	let catalogue: { url: string; init?: RequestInit }[] = [];
	let catalogueDown = false;

	const discovery = (): DiscoveryServices => ({
		modelsDev: createModelsDevSource({
			fetchOptions: {
				resolve: publicResolver,
				fetch: (url, init) => {
					catalogue.push({ url, init });
					if (catalogueDown) return Promise.reject(new Error('offline'));
					return Promise.resolve(Response.json(modelsDevExcerpt));
				}
			}
		}),
		// The mock servers are on this machine; the hosted addresses are public.
		fetchOptions: { allowPrivate: true }
	});

	function deps(keys: ProviderKeys = { mistral: apiKey, anthropic: anthropicKey }): LlmAdminDeps {
		return {
			db: database.db,
			keys: () => keys,
			baseUrls: { mistral: mock.url, anthropic: anthropic.url },
			gateway: () => {
				throw new Error('discovery must not use the gateway');
			},
			discovery,
			jobs: () => ({
				enqueue: () => Promise.resolve({ jobRunId: 'x', outcome: 'queued', status: 'queued' })
			}),
			stepUp: {
				require: () => {
					if (!fresh) error(403, 'Confirm that it is you', { code: 'step_up_required' });
					return Promise.resolve();
				}
			},
			actorOf: () => ({ id: null, ipHash: 'hashed' })
		};
	}

	function eventFor(
		user: SessionUser | null,
		fields: Record<string, string | string[]> = {}
	): LlmAdminEvent {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) {
			for (const one of Array.isArray(value) ? value : [value]) body.append(name, one);
		}
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL('http://localhost/admin/slots'),
			request: new Request('http://localhost/admin/slots', { method: 'POST', body }),
			isDataRequest: false,
			getClientAddress: () => '203.0.113.9'
		};
	}

	async function thrownBy(run: () => unknown): Promise<unknown> {
		try {
			await run();
		} catch (thrown) {
			return thrown;
		}
		return undefined;
	}

	const slotOf = async (role: string) =>
		(await listModelSlots(database.db)).find((slot) => slot.role === role);

	beforeAll(async () => {
		database = await createTestDatabase();
		const [ada, mia] = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' },
				{ name: '', email: 'mia@example.org', emailVerified: true }
			])
			.returning();
		if (!ada || !mia) throw new Error('users');
		admin = {
			id: ada.id,
			email: ada.email,
			name: 'Ada Admin',
			role: 'admin',
			locale: 'en',
			timeZone: 'UTC'
		};
		member = { ...admin, id: mia.id, email: mia.email, name: '', role: 'member' };
		mock = await startMockProvider('mistral');
		anthropic = await startMockProvider('anthropic');
	});
	afterAll(async () => {
		await mock.close();
		await anthropic.close();
		await database.drop();
	});
	beforeEach(() => {
		fresh = true;
		catalogue = [];
		catalogueDown = false;
		mock.models(mistralList);
	});

	describe('who may use it', () => {
		const calls: Record<string, (user: SessionUser | null) => unknown> = {
			discover: (user) =>
				discoverSlotAction(
					deps(),
					eventFor(user, { role: 'author', provider: 'mistral', model: '' })
				)
		};

		it('sends a visitor to sign in and refuses a member, and changes nothing', async () => {
			for (const [name, run] of Object.entries(calls)) {
				const visitor = await thrownBy(() => run(null));
				expect(JSON.stringify(visitor), name).toContain('/sign-in');
				const refused = await thrownBy(() => run(member));
				expect(isHttpError(refused) && refused.status, name).toBe(403);
			}
			expect(await listModelSlots(database.db)).toEqual([]);
			expect(mock.requests.filter((request) => request.method === 'GET')).toEqual([]);
			expect(catalogue).toEqual([]);
		});

		it('lets an admin use it without a step-up, as for the other slot actions', async () => {
			fresh = false;
			const found = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: '' })
			);
			expect(found).toMatchObject({ done: true });
		});

		it('does the same through the route files', async () => {
			for (const action of ['discover', 'save', 'clear', 'test'] as const) {
				const refused = await thrownBy(() => slotsRoute.actions[action](eventFor(member) as never));
				expect(isHttpError(refused) && refused.status, action).toBe(403);
			}
		});
	});

	describe('discovery', () => {
		it('lists the models of the provider without asking models.dev', async () => {
			const result = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: '' })
			);
			expect(result).toMatchObject({ done: true });
			const outcome = (result as { outcome: { models: string[]; modelsDev: { status: string } } })
				.outcome;
			expect(outcome.models).toEqual(['mistral-large-4', 'mistral-small-2603']);
			expect(outcome.modelsDev.status).toBe('not_asked');
			expect(catalogue).toEqual([]);
		});

		it('fills the gaps from models.dev and marks every source, with no key to models.dev', async () => {
			const result = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			const { outcome } = result as { outcome: { facts: Record<string, { source: string }> } };
			expect(outcome.facts.contextWindow).toEqual({ value: 1048576, source: 'endpoint' });
			expect(outcome.facts.vision).toEqual({ value: true, source: 'endpoint' });
			expect(outcome.facts.maxOutput).toEqual({ value: 262144, source: 'models.dev' });
			expect(outcome.facts.price).toEqual({
				value: { inputPerMTok: 0.7, outputPerMTok: 2.1 },
				source: 'models.dev'
			});
			expect(catalogue).toHaveLength(1);
			expect(catalogue[0].url).toBe('https://models.dev/api.json');
			expect(JSON.stringify(catalogue)).not.toContain(apiKey);
			expect(catalogue[0].init?.headers).toEqual({ accept: 'application/json' });
			const asked = mock.requests[mock.requests.length - 1];
			expect(asked.headers.authorization).toBe(`Bearer ${apiKey}`);
			expect(JSON.stringify(result)).not.toContain(apiKey);
		});

		it('keeps what the admin entered by hand when it is looked up again', async () => {
			const shown = { contextWindow: { value: 4096, source: 'manual' } };
			const result = await discoverSlotAction(
				deps(),
				eventFor(admin, {
					role: 'author',
					provider: 'mistral',
					model: 'mistral-large-4',
					facts: JSON.stringify(shown)
				})
			);
			const { outcome } = result as {
				outcome: { facts: Record<string, { source: string; value: unknown }> };
			};
			expect(outcome.facts.contextWindow).toEqual({ value: 4096, source: 'manual' });
			expect(outcome.facts.maxOutput?.source).toBe('models.dev');
		});

		it('is a visible state when the endpoint or models.dev fails, never an error', async () => {
			mock.models({ status: 500 });
			const endpointDown = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			expect((endpointDown as { outcome: { endpoint: unknown } }).outcome.endpoint).toEqual({
				status: 'failed',
				code: 'server_error'
			});
			mock.models(mistralList);
			catalogueDown = true;
			const bothSlow = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			const { outcome } = bothSlow as {
				outcome: { modelsDev: unknown; facts: Record<string, unknown> };
			};
			expect(outcome.modelsDev).toEqual({ status: 'failed', code: 'network' });
			expect(outcome.facts.contextWindow).toBeDefined();
			expect(outcome.facts.maxOutput).toBeUndefined();
		});

		it('does not follow the endpoint to an address in a private range', async () => {
			mock.models({ status: 302, location: 'http://169.254.169.254/latest/meta-data' });
			const result = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			expect((result as { outcome: { endpoint: unknown } }).outcome.endpoint).toEqual({
				status: 'failed',
				code: 'blocked_redirect'
			});
		});

		it('audits the lookup with words and numbers, never the key', async () => {
			await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			const { items } = await listAuditEntries(database.db, {
				actionPrefix: 'model_slot.discover'
			});
			expect(items.length).toBeGreaterThan(0);
			expect(JSON.stringify(items)).not.toContain(apiKey);
			expect(items[0].detail).toMatchObject({ model: 'mistral-large-4' });
		});
	});

	describe('saving a slot', () => {
		beforeEach(async () => {
			await database.db.delete(schema.modelSlot);
		});

		it('marks a value that was typed as manual and keeps the source of one that was not', async () => {
			const found = await discoverSlotAction(
				deps(),
				eventFor(admin, { role: 'author', provider: 'mistral', model: 'mistral-large-4' })
			);
			const { outcome } = found as { outcome: { facts: Record<string, { value: unknown }> } };
			const saved = await saveSlotAction(
				deps(),
				eventFor(admin, {
					role: 'author',
					provider: 'mistral',
					model: 'mistral-large-4',
					facts: JSON.stringify(outcome.facts),
					contextWindow: '500000',
					maxOutput: '262144',
					vision: 'yes',
					tools: 'yes',
					structuredOutput: 'yes',
					embeddings: '',
					inputPerMTok: '0.7',
					outputPerMTok: '2.1'
				})
			);
			expect(saved).toMatchObject({ done: true });
			const params = (await slotOf('author'))!.params as Record<string, unknown>;
			const facts = parseFacts(params.facts);
			expect(facts.contextWindow).toEqual({ value: 500000, source: 'manual' });
			expect(facts.maxOutput?.source).toBe('models.dev');
			expect(facts.vision?.source).toBe('endpoint');
			expect(facts.price?.source).toBe('models.dev');
			expect(facts.embeddings).toBeUndefined();
			// The price the gateway uses is the one of the form.
			expect(params.price).toEqual({ inputPerMTok: 0.7, outputPerMTok: 2.1 });
			const screen = await loadSlots(deps(), eventFor(admin));
			const row = screen.slots.find((slot) => slot.role === 'author');
			expect(row?.facts.contextWindow?.source).toBe('manual');
		});

		it('saves without any discovery and without the facts fields', async () => {
			const saved = await saveSlotAction(
				deps(),
				eventFor(admin, { role: 'tutor', provider: 'mistral', model: 'anything-typed' })
			);
			expect(saved).toMatchObject({ done: true });
			expect((await slotOf('tutor'))!.model).toBe('anything-typed');
			const refused = await saveSlotAction(
				deps(),
				eventFor(admin, { role: 'tutor', provider: 'mistral', model: 'x', contextWindow: '1.5' })
			);
			expect(isHttpError(refused)).toBe(false);
			expect(refused).toMatchObject({ status: 400 });
		});
	});

	it('discovers and saves on both providers, falls back without the Anthropic key, and leaves the call log alone', async () => {
		await database.db.delete(schema.modelSlot);
		const callsBefore = (await listLlmCalls(database.db, { limit: 200 })).length;
		anthropic.models({
			data: [
				{
					id: 'claude-opus-5-5',
					type: 'model',
					max_input_tokens: 1000000,
					max_tokens: 128000,
					capabilities: { image_input: { supported: true } }
				}
			],
			has_more: false
		});

		// The Anthropic list is read with its own credential, models.dev fills the price.
		const found = await discoverSlotAction(
			deps(),
			eventFor(admin, { role: 'tutor', provider: 'anthropic', model: 'claude-opus-5-5' })
		);
		const { outcome } = found as {
			outcome: { models: string[]; facts: Record<string, { source: string; value: unknown }> };
		};
		expect(outcome.models).toEqual(['claude-opus-5-5']);
		expect(outcome.facts.contextWindow).toEqual({ value: 1000000, source: 'endpoint' });
		expect(outcome.facts.price).toEqual({
			value: { inputPerMTok: 4, outputPerMTok: 20 },
			source: 'models.dev'
		});
		const asked = anthropic.requests[anthropic.requests.length - 1];
		expect(asked.headers['x-api-key']).toBe(anthropicKey);
		expect(asked.headers.authorization).toBeUndefined();

		const saved = await saveSlotAction(
			deps(),
			eventFor(admin, {
				role: 'tutor',
				provider: 'anthropic',
				model: 'claude-opus-5-5',
				facts: JSON.stringify(outcome.facts)
			})
		);
		expect(saved).toMatchObject({ done: true });
		const withKey = await loadSlots(deps(), eventFor(admin));
		expect(withKey.slots.find((slot) => slot.role === 'tutor')).toMatchObject({
			source: 'stored',
			provider: 'anthropic',
			model: 'claude-opus-5-5',
			priced: true
		});
		// Embeddings exist only at Mistral.
		expect(
			await discoverSlotAction(deps(), eventFor(admin, { role: 'embed', provider: 'anthropic' }))
		).toMatchObject({ status: 409 });

		// The key is gone: the role is served by its Mistral default, the screen names both, and
		// Anthropic is neither offered nor asked.
		const mistralOnly = { mistral: apiKey };
		const requestsBefore = anthropic.requests.length;
		const without = await loadSlots(deps(mistralOnly), eventFor(admin));
		expect(without.keys).toEqual({ mistral: true, anthropic: false });
		expect(without.slots.find((slot) => slot.role === 'tutor')).toMatchObject({
			source: 'fallback',
			provider: 'mistral',
			model: 'mistral-small-2603',
			stored: { providerLabel: 'Anthropic', model: 'claude-opus-5-5' },
			providers: [{ value: 'mistral', label: 'Mistral' }]
		});
		expect(
			await discoverSlotAction(
				deps(mistralOnly),
				eventFor(admin, { role: 'tutor', provider: 'anthropic', model: 'claude-opus-5-5' })
			)
		).toMatchObject({ status: 409, data: { problem: 'provider_unavailable' } });
		expect(anthropic.requests.length).toBe(requestsBefore);
		expect((await slotOf('tutor'))!.provider).toBe('anthropic');

		// No key in a page, an audit entry or the catalogue requests; no row in the call log.
		const audit = await listAuditEntries(database.db, { actionPrefix: 'model_slot.' });
		const shown = JSON.stringify([withKey, without, audit.items, catalogue]);
		expect(shown).not.toContain(apiKey);
		expect(shown).not.toContain(anthropicKey);
		expect((await listLlmCalls(database.db, { limit: 200 })).length).toBe(callsBefore);
	});
});
