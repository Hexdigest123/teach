import { error, isHttpError } from '@sveltejs/kit';
import {
	listAuditEntries,
	listLlmCalls,
	listModelSlots,
	listProvidersWithKey,
	schema
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	createModelsDevSource,
	Keyring,
	mistralPreset,
	parseFacts,
	type DiscoveryServices
} from '@teach/llm';
import { modelsDevExcerpt, startMockProvider, type MockProvider } from '@teach/llm/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as slotsRoute from '../../../routes/admin/slots/+page.server.ts';
import type { SessionUser } from '../auth/types.ts';
import type { LlmAdminDeps, LlmAdminEvent } from './llm-shared.ts';
import { createProviderAction, updateProviderAction } from './providers.ts';
import {
	applyPresetAction,
	discoverSlotAction,
	loadSlots,
	previewPresetAction,
	saveSlotAction,
	type PresetPreview
} from './slots.ts';

// Model discovery and the Mistral preset, against local mock servers for the provider's model
// list and a recorded excerpt of models.dev. The last test is the integration test of the
// package: discovery through the admin handlers, the preset preview and confirmation, and a call
// log that none of it touches.

const keyring = new Keyring([{ version: 1, key: Buffer.alloc(32, 9) }], 1);
const apiKey = 'sk-mistral-0123456789abcdef-LAST';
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

describe('model discovery and the Mistral preset', () => {
	let database: TestDatabase;
	let admin: SessionUser;
	let member: SessionUser;
	let mock: MockProvider;
	let providerId = '';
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
		})
	});

	function deps(): LlmAdminDeps {
		return {
			db: database.db,
			keyring: () => keyring,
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
		// A provider on the local mock server, approved as a private address like a local model server.
		const created = await createProviderAction(
			deps(),
			eventFor(admin, {
				kind: 'mistral',
				label: 'Mistral mock',
				apiKey,
				baseUrl: mock.url,
				allowPrivate: 'on'
			})
		);
		expect(created).toMatchObject({ done: true });
		providerId = (await listProvidersWithKey(database.db))[0].id;
	});
	afterAll(async () => {
		await mock.close();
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
			discover: (user) => discoverSlotAction(deps(), eventFor(user, { providerId, model: '' })),
			preview: (user) => previewPresetAction(deps(), eventFor(user, { providerId })),
			apply: (user) => applyPresetAction(deps(), eventFor(user, { providerId, role: 'tutor' }))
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

		it('lets an admin use all three without a step-up, as for the other slot actions', async () => {
			fresh = false;
			const found = await discoverSlotAction(deps(), eventFor(admin, { providerId, model: '' }));
			expect(found).toMatchObject({ done: true });
			const preview = await previewPresetAction(deps(), eventFor(admin, { providerId }));
			expect(preview).toMatchObject({ done: true });
		});

		it('does the same through the route files', async () => {
			for (const action of ['discover', 'preview', 'apply'] as const) {
				const refused = await thrownBy(() => slotsRoute.actions[action](eventFor(member) as never));
				expect(isHttpError(refused) && refused.status, action).toBe(403);
			}
		});
	});

	describe('discovery', () => {
		it('lists the models of the provider without asking models.dev', async () => {
			const result = await discoverSlotAction(deps(), eventFor(admin, { providerId, model: '' }));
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
				eventFor(admin, { providerId, model: 'mistral-large-4' })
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
			expect(JSON.stringify(catalogue)).not.toContain('Mistral mock');
			expect(catalogue[0].init?.headers).toEqual({ accept: 'application/json' });
			const asked = mock.requests[mock.requests.length - 1];
			expect(asked.headers.authorization).toBe(`Bearer ${apiKey}`);
			expect(JSON.stringify(result)).not.toContain(apiKey);
		});

		it('keeps what the admin entered by hand when it is looked up again', async () => {
			const shown = { contextWindow: { value: 4096, source: 'manual' } };
			const result = await discoverSlotAction(
				deps(),
				eventFor(admin, { providerId, model: 'mistral-large-4', facts: JSON.stringify(shown) })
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
				eventFor(admin, { providerId, model: 'mistral-large-4' })
			);
			expect((endpointDown as { outcome: { endpoint: unknown } }).outcome.endpoint).toEqual({
				status: 'failed',
				code: 'server_error'
			});
			mock.models(mistralList);
			catalogueDown = true;
			const bothSlow = await discoverSlotAction(
				deps(),
				eventFor(admin, { providerId, model: 'mistral-large-4' })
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
				eventFor(admin, { providerId, model: 'mistral-large-4' })
			);
			expect((result as { outcome: { endpoint: unknown } }).outcome.endpoint).toEqual({
				status: 'failed',
				code: 'blocked_redirect'
			});
		});

		it('audits the lookup with words and numbers, never the key', async () => {
			await discoverSlotAction(deps(), eventFor(admin, { providerId, model: 'mistral-large-4' }));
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
				eventFor(admin, { providerId, model: 'mistral-large-4' })
			);
			const { outcome } = found as { outcome: { facts: Record<string, { value: unknown }> } };
			const saved = await saveSlotAction(
				deps(),
				eventFor(admin, {
					role: 'author',
					providerId,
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
			expect(row?.set && row.facts.contextWindow?.source).toBe('manual');
		});

		it('saves without any discovery and without the facts fields', async () => {
			const saved = await saveSlotAction(
				deps(),
				eventFor(admin, { role: 'tutor', providerId, model: 'anything-typed' })
			);
			expect(saved).toMatchObject({ done: true });
			expect((await slotOf('tutor'))!.model).toBe('anything-typed');
			const refused = await saveSlotAction(
				deps(),
				eventFor(admin, { role: 'tutor', providerId, model: 'x', contextWindow: '1.5' })
			);
			expect(isHttpError(refused)).toBe(false);
			expect(refused).toMatchObject({ status: 400 });
		});
	});

	describe('the base URL of a provider', () => {
		it('stores the hosted address of the kind as no address, and an own one as it is', async () => {
			const created = await createProviderAction(
				deps(),
				eventFor(admin, {
					kind: 'mistral',
					label: 'Hosted',
					apiKey,
					baseUrl: 'https://api.mistral.ai/v1'
				})
			);
			expect(created).toMatchObject({ done: true });
			const hosted = (await listProvidersWithKey(database.db)).find(
				(row) => row.label === 'Hosted'
			)!;
			expect(hosted.baseUrl).toBeNull();
			await updateProviderAction(
				deps(),
				eventFor(admin, { id: hosted.id, label: 'Hosted', baseUrl: 'https://eu.example.org/v1' })
			);
			const own = (await listProvidersWithKey(database.db)).find((row) => row.label === 'Hosted')!;
			expect(own.baseUrl).toBe('https://eu.example.org/v1');
		});
	});

	it('discovers, previews the preset, confirms it, and leaves the call log alone', async () => {
		await database.db.delete(schema.modelSlot);
		const callsBefore = (await listLlmCalls(database.db, { limit: 200 })).length;

		// An admin has set the author by hand already.
		await saveSlotAction(
			deps(),
			eventFor(admin, { role: 'author', providerId, model: 'my-own-model', contextWindow: '8000' })
		);

		// Discovery for a typed model, through the logic of the route's action.
		const found = await discoverSlotAction(
			deps(),
			eventFor(admin, { providerId, model: 'mistral-small-2603' })
		);
		expect(found).toMatchObject({ done: true, form: 'discover' });

		// The preview changes nothing and lists the slot that is set, unticked by the page.
		const slotsBefore = await listModelSlots(database.db);
		const previewed = await previewPresetAction(deps(), eventFor(admin, { providerId }));
		const preview = (previewed as { preview: PresetPreview }).preview;
		expect(await listModelSlots(database.db)).toEqual(slotsBefore);
		expect(preview.version).toBe(mistralPreset.version);
		expect(preview.rows.map((row) => row.role)).toHaveLength(8);
		const rowOf = (role: string) => preview.rows.find((row) => row.role === role)!;
		expect(rowOf('author')).toMatchObject({
			state: 'different',
			model: 'mistral-large-4',
			current: { model: 'my-own-model' },
			listed: true
		});
		expect(rowOf('tutor')).toMatchObject({ state: 'empty', model: 'mistral-small-2603' });
		// The embedding model is not in the provider's list, which the preview says.
		expect(rowOf('embed')).toMatchObject({ model: 'mistral-embed', listed: false });

		// Confirming only the ticked roles writes them, with facts, and leaves the author alone.
		const applied = await applyPresetAction(
			deps(),
			eventFor(admin, {
				providerId,
				role: ['tutor', 'explainer', 'embed', 'not-a-role'],
				model: 'injected-by-the-form'
			})
		);
		expect(applied).toMatchObject({ done: true, applied: ['tutor', 'explainer', 'embed'] });
		const slots = await listModelSlots(database.db);
		expect(slots.map((slot) => slot.role).sort()).toEqual([
			'author',
			'embed',
			'explainer',
			'tutor'
		]);
		expect((await slotOf('author'))!.model).toBe('my-own-model');
		expect((await slotOf('tutor'))!.model).toBe('mistral-small-2603');
		expect((await slotOf('embed'))!.model).toBe('mistral-embed');
		const tutor = { facts: parseFacts((await slotOf('tutor'))!.params.facts) };
		expect(tutor.facts.contextWindow?.source).toBe('endpoint');
		expect(tutor.facts.maxOutput?.source).toBe('models.dev');
		const embed = { facts: parseFacts((await slotOf('embed'))!.params.facts) };
		expect(embed.facts.embeddings?.value).toBe(true);

		// Ticking the author as well overwrites it, and nothing else changes it.
		await applyPresetAction(deps(), eventFor(admin, { providerId, role: 'author' }));
		expect((await slotOf('author'))!.model).toBe('mistral-large-4');

		// A role with settings in the preset gets them with its model: vision reads with reasoning off.
		await applyPresetAction(deps(), eventFor(admin, { providerId, role: 'vision' }));
		expect(await slotOf('vision')).toMatchObject({
			model: 'mistral-small-2603',
			params: { reasoningEffort: 'none' }
		});
		expect((await slotOf('author'))!.params).toMatchObject({ reasoningEffort: 'low' });
		expect((await slotOf('tutor'))!.params).not.toHaveProperty('reasoningEffort');

		// A provider of another kind and an empty selection are refused, and nothing is written.
		expect(
			await applyPresetAction(deps(), eventFor(admin, { providerId, role: 'unknown' }))
		).toMatchObject({ status: 400 });
		expect(
			await previewPresetAction(deps(), eventFor(admin, { providerId: crypto.randomUUID() }))
		).toMatchObject({ status: 404 });

		// The audit entries name the preset; the call log has no row from any of it.
		const sets = await listAuditEntries(database.db, { actionPrefix: 'model_slot.set' });
		expect(
			sets.items.filter(
				(entry) =>
					(entry.detail as { preset?: string }).preset === `mistral@${mistralPreset.version}`
			)
		).toHaveLength(5);
		expect(JSON.stringify(sets.items)).not.toContain(apiKey);
		expect((await listLlmCalls(database.db, { limit: 200 })).length).toBe(callsBefore);
	});
});
