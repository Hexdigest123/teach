import { error, isHttpError, isRedirect } from '@sveltejs/kit';
import {
	getJobRun,
	insertJobRun,
	insertLlmCall,
	listAuditEntries,
	listBudgets,
	listModelSlots,
	markJobRunFailed,
	schema,
	type JobRun
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createDbStore, createGateway, type ModelResponse, type ProviderKeys } from '@teach/llm';
import { stubProvider } from '@teach/llm/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as budgetsRoute from '../../../routes/admin/budgets/+page.server.ts';
import * as jobsRoute from '../../../routes/admin/jobs/+page.server.ts';
import * as slotsRoute from '../../../routes/admin/slots/+page.server.ts';
import * as usageRoute from '../../../routes/admin/usage/+page.server.ts';
import { STEP_UP_REQUIRED } from '../../step-up.ts';
import { accessFor } from '../auth/access.ts';
import type { SessionUser } from '../auth/types.ts';
import { loadBudgets, removeBudgetAction, setBudgetAction } from './budgets.ts';
import { loadJobs, retryJobAction } from './jobs.ts';
import type { LlmAdminDeps, LlmAdminEvent } from './llm-shared.ts';
import {
	clearSlotAction,
	discoverSlotAction,
	loadSlots,
	saveSlotAction,
	testSlotAction
} from './slots.ts';
import { loadUsage } from './usage.ts';

// Authorisation of every route of the model and job screens: a visitor is sent to sign in, a
// member is refused with 403, an admin who has not confirmed it is them cannot change a budget,
// and an admin who has can use everything. The rest checks what the screens promise.

const mistralOnly: ProviderKeys = { mistral: 'mk-live-0123456789abcdefWXYZ' };
const bothKeys: ProviderKeys = { ...mistralOnly, anthropic: 'ak-live-0123456789abcdefWXYZ' };

const reply = (value: unknown): ModelResponse => ({
	text: JSON.stringify(value),
	usage: { inputTokens: 40, outputTokens: 10 },
	finishReason: 'stop'
});

describe('the admin screens for models and jobs', () => {
	let database: TestDatabase;
	let admin: SessionUser;
	let member: SessionUser;
	let fresh = false;
	const enqueued: { kind: string; input: unknown; target: unknown }[] = [];
	const stub = stubProvider((request) => {
		const word = /<<<DATA word>>>\n(\w+)\n<<<END word>>>/.exec(
			JSON.stringify(request.messages).replaceAll('\\n', '\n')
		)?.[1];
		return reply({ ok: true, echo: word ?? 'none' });
	});

	function deps(overrides: Partial<LlmAdminDeps> = {}): LlmAdminDeps {
		return {
			db: database.db,
			keys: () => mistralOnly,
			gateway: () =>
				createGateway({
					store: createDbStore({ db: database.db, keys: mistralOnly }),
					adapterFor: () => stub
				}),
			jobs: () => ({
				enqueue: (kind, input, target) => {
					enqueued.push({ kind, input, target });
					return Promise.resolve({ jobRunId: 'x', outcome: 'queued', status: 'queued' });
				}
			}),
			stepUp: {
				require: () => {
					if (!fresh) error(403, 'Confirm that it is you to continue', { code: STEP_UP_REQUIRED });
					return Promise.resolve();
				}
			},
			actorOf: () => ({ id: null, ipHash: 'hashed-address' }),
			...overrides
		};
	}

	function eventFor(
		user: SessionUser | null,
		fields: Record<string, string> = {},
		search = ''
	): LlmAdminEvent {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL(`http://localhost/admin/x${search}`),
			request: new Request(`http://localhost/admin/x${search}`, { method: 'POST', body }),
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
			locale: 'de',
			timeZone: 'Europe/Berlin'
		};
		member = { ...admin, id: mia.id, email: mia.email, name: '', role: 'member' };
	});
	afterAll(() => database.drop());

	/** Every handler of the five routes, called with the dependencies of the test. */
	const handlers: Record<string, (user: SessionUser | null) => unknown> = {
		'slots load': (user) => loadSlots(deps(), eventFor(user)),
		'slots save': (user) => saveSlotAction(deps(), eventFor(user, { role: 'tutor' })),
		'slots clear': (user) => clearSlotAction(deps(), eventFor(user, { role: 'tutor' })),
		'slots test': (user) => testSlotAction(deps(), eventFor(user, { role: 'tutor' })),
		// Without its key the provider is refused before any request leaves the server.
		'slots discover': (user) =>
			discoverSlotAction(
				deps(),
				eventFor(user, { role: 'tutor', provider: 'anthropic', model: 'x' })
			),
		'budgets load': (user) => loadBudgets(deps(), eventFor(user)),
		'budgets set': (user) =>
			setBudgetAction(deps(), eventFor(user, { scope: 'instance', limit: '5' })),
		'budgets remove': (user) =>
			removeBudgetAction(deps(), eventFor(user, { id: crypto.randomUUID() })),
		'usage load': (user) => loadUsage(deps(), eventFor(user)),
		'jobs load': (user) => loadJobs(deps(), eventFor(user)),
		'jobs retry': (user) => retryJobAction(deps(), eventFor(user, { id: crypto.randomUUID() }))
	};
	const stepUpHandlers = ['budgets set', 'budgets remove'];

	describe('who may use them', () => {
		it('lists every route as admin only', () => {
			for (const route of ['slots', 'budgets', 'usage', 'jobs']) {
				expect(accessFor(`/admin/${route}`)).toBe('admin');
			}
		});

		it('sends a person who is not signed in to the sign-in page', async () => {
			for (const [name, run] of Object.entries(handlers)) {
				const thrown = await thrownBy(() => run(null));
				expect(isRedirect(thrown) && thrown.location, name).toMatch(/^\/sign-in/);
			}
		});

		it('refuses a member with 403 and changes nothing', async () => {
			fresh = true;
			for (const [name, run] of Object.entries(handlers)) {
				const thrown = await thrownBy(() => run(member));
				expect(isHttpError(thrown) && thrown.status, name).toBe(403);
			}
			expect(await listModelSlots(database.db)).toEqual([]);
			expect(await listBudgets(database.db)).toEqual([]);
			expect((await listAuditEntries(database.db, { actionPrefix: 'model_slot.' })).items).toEqual(
				[]
			);
		});

		it('does the same through the route files, where the dependencies are not injected', async () => {
			const routes = [
				['slots', slotsRoute],
				['budgets', budgetsRoute],
				['usage', usageRoute],
				['jobs', jobsRoute]
			] as const;
			for (const [name, route] of routes) {
				const asMember = await thrownBy(() => route.load(eventFor(member) as never));
				expect(isHttpError(asMember) && asMember.status, name).toBe(403);
				const asNobody = await thrownBy(() => route.load(eventFor(null) as never));
				expect(isRedirect(asNobody), name).toBe(true);
				if ('actions' in route) {
					const actions: Record<string, (event: never) => unknown> = route.actions;
					for (const [action, run] of Object.entries(actions)) {
						const refused = await thrownBy(() => run(eventFor(member) as never));
						expect(isHttpError(refused) && refused.status, `${name} ${action}`).toBe(403);
					}
				}
			}
		});

		it('refuses an admin without a step-up the changes of budgets, and changes nothing', async () => {
			fresh = false;
			for (const name of stepUpHandlers) {
				const run = handlers[name];
				const thrown = await thrownBy(() => run?.(admin));
				expect(isHttpError(thrown) && thrown.status, name).toBe(403);
				expect(isHttpError(thrown) && (thrown.body as { code?: string }).code, name).toBe(
					STEP_UP_REQUIRED
				);
			}
			expect(await listBudgets(database.db)).toEqual([]);
			expect((await listAuditEntries(database.db, { actionPrefix: 'budget.' })).items).toEqual([]);
		});

		it('lets an admin with a step-up use all of them', async () => {
			fresh = true;
			for (const [name, run] of Object.entries(handlers)) {
				const thrown = await thrownBy(() => run(admin));
				expect(thrown, name).toBeUndefined();
			}
		});
	});

	describe('slots', () => {
		it('are saved and cleared with an audit entry, and tested through the gateway', async () => {
			fresh = true;
			const live = (keys: ProviderKeys) =>
				deps({
					keys: () => keys,
					gateway: () =>
						createGateway({
							store: createDbStore({ db: database.db, keys }),
							adapterFor: () => stub
						})
				});

			const saved = await saveSlotAction(
				live(bothKeys),
				eventFor(admin, {
					role: 'explainer',
					provider: 'anthropic',
					model: 'claude-sonnet-5-5',
					temperature: '0,2',
					maxTokens: '800',
					reasoningEffort: 'low'
				})
			);
			expect(saved).toMatchObject({ form: 'save', done: true, role: 'explainer' });
			const page = await loadSlots(live(bothKeys), eventFor(admin));
			expect(page.keys).toEqual({ mistral: true, anthropic: true });
			expect(page.slots.find((slot) => slot.role === 'explainer')).toMatchObject({
				source: 'stored',
				provider: 'anthropic',
				model: 'claude-sonnet-5-5',
				temperature: 0.2,
				maxTokens: 800,
				reasoningEffort: 'low'
			});
			expect(page.slots.find((slot) => slot.role === 'tutor')).toMatchObject({
				source: 'default',
				provider: 'mistral',
				model: 'mistral-small-2603',
				stored: null
			});
			expect(page.slots.find((slot) => slot.role === 'embed')?.providers).toEqual([
				{ value: 'mistral', label: 'Mistral' }
			]);

			// The Anthropic key is gone: the Mistral default serves the role, and the page says so.
			const without = await loadSlots(live(mistralOnly), eventFor(admin));
			expect(without.keys).toEqual({ mistral: true, anthropic: false });
			// The delivery of background calls is shown as the environment sets it; live by default.
			expect(without.backgroundMode).toBe('live');
			expect(
				(await loadSlots({ ...live(mistralOnly), backgroundMode: () => 'batch' }, eventFor(admin)))
					.backgroundMode
			).toBe('batch');
			expect(without.slots.find((slot) => slot.role === 'explainer')).toMatchObject({
				source: 'fallback',
				provider: 'mistral',
				model: 'mistral-small-2603',
				stored: { providerLabel: 'Anthropic', model: 'claude-sonnet-5-5' },
				providers: [{ value: 'mistral', label: 'Mistral' }]
			});
			expect(JSON.stringify([page, without])).not.toContain('live-0123456789');
			expect(
				await saveSlotAction(
					live(mistralOnly),
					eventFor(admin, { role: 'tutor', provider: 'anthropic', model: 'claude' })
				)
			).toMatchObject({ status: 409, data: { problem: 'provider_unavailable' } });
			expect(
				await saveSlotAction(
					live(bothKeys),
					eventFor(admin, { role: 'embed', provider: 'anthropic', model: 'claude' })
				)
			).toMatchObject({ status: 409 });

			const tested = await testSlotAction(live(bothKeys), eventFor(admin, { role: 'explainer' }));
			expect(tested).toMatchObject({ form: 'test', done: true, outcome: { ok: true } });
			// A role nobody set is served by its default.
			const byDefault = await testSlotAction(
				live(mistralOnly),
				eventFor(admin, { role: 'grader' })
			);
			expect(byDefault).toMatchObject({ outcome: { ok: true, model: 'mistral-large-4' } });

			await clearSlotAction(live(bothKeys), eventFor(admin, { role: 'explainer' }));
			expect(
				(await loadSlots(live(bothKeys), eventFor(admin))).slots.find(
					(slot) => slot.role === 'explainer'
				)
			).toMatchObject({ source: 'default', model: 'mistral-small-2603' });
			expect(
				await clearSlotAction(live(bothKeys), eventFor(admin, { role: 'explainer' }))
			).toMatchObject({ status: 404 });
			const actions = (
				await listAuditEntries(database.db, { actionPrefix: 'model_slot.' })
			).items.map((entry) => entry.action);
			// Set once, tested twice, cleared once here; the earlier test of all handlers added its own.
			expect(actions.filter((action) => action === 'model_slot.set').length).toBeGreaterThanOrEqual(
				1
			);
			expect(actions).toContain('model_slot.clear');
			expect(
				actions.filter((action) => action === 'model_slot.test').length
			).toBeGreaterThanOrEqual(2);
			const audited = JSON.stringify(
				(await listAuditEntries(database.db, { actionPrefix: 'model_slot.' })).items
			);
			expect(audited).not.toContain('live-0123456789');
		});

		it('refuse a form that is not whole and a price with one value only', async () => {
			fresh = true;
			const incomplete = await saveSlotAction(deps(), eventFor(admin, { role: 'tutor' }));
			expect(incomplete).toMatchObject({ status: 400 });
			const half = await saveSlotAction(
				deps(),
				eventFor(admin, {
					role: 'tutor',
					provider: 'mistral',
					model: 'm',
					inputPerMTok: '1'
				})
			);
			expect(half).toMatchObject({ status: 400 });
		});
	});

	describe('budgets', () => {
		it('are set and removed after a step-up, audited with the old and the new limit', async () => {
			fresh = true;
			const set = await setBudgetAction(
				deps(),
				eventFor(admin, { scope: 'instance', limit: '12,50' })
			);
			expect(set).toMatchObject({ form: 'set', done: true });
			await setBudgetAction(deps(), eventFor(admin, { scope: 'instance', limit: '20' }));
			const [budget] = await listBudgets(database.db);
			expect(budget?.limitMicroUsd).toBe(20_000_000);
			const { items } = await listAuditEntries(database.db, { action: 'budget.set' });
			expect(JSON.stringify(items)).toContain('12500000');
			await removeBudgetAction(deps(), eventFor(admin, { id: budget?.id ?? '' }));
			expect(await listBudgets(database.db)).toEqual([]);
			expect((await listAuditEntries(database.db, { action: 'budget.remove' })).items).toHaveLength(
				1
			);
		});

		it('refuse an unknown person, an unknown course and a limit that is not an amount', async () => {
			fresh = true;
			expect(
				await setBudgetAction(
					deps(),
					eventFor(admin, { scope: 'user', target: 'nobody@example.org', limit: '5' })
				)
			).toMatchObject({ status: 400 });
			expect(
				await setBudgetAction(
					deps(),
					eventFor(admin, { scope: 'course', target: crypto.randomUUID(), limit: '5' })
				)
			).toMatchObject({ status: 400 });
			for (const limit of ['', 'abc', '-3', '1e9']) {
				expect(
					await setBudgetAction(deps(), eventFor(admin, { scope: 'instance', limit }))
				).toMatchObject({ status: 400 });
			}
		});

		it('say why a call was refused: whose limit, and what is spent against it', async () => {
			fresh = true;
			await setBudgetAction(
				deps(),
				eventFor(admin, { scope: 'user', target: 'mia@example.org', limit: '1' })
			);
			await insertLlmCall(database.db, {
				role: 'tutor',
				provider: null,
				model: 'm',
				promptId: 'p',
				promptVersion: 1,
				inputTokens: 1,
				outputTokens: 1,
				costMicroUsd: 1_500_000,
				latencyMs: 1,
				repairRounds: 0,
				status: 'ok',
				userId: member.id
			});
			await insertLlmCall(database.db, {
				role: 'tutor',
				provider: null,
				model: 'm',
				promptId: 'p',
				promptVersion: 1,
				inputTokens: 0,
				outputTokens: 0,
				costMicroUsd: 0,
				latencyMs: 0,
				repairRounds: 0,
				status: 'budget_reached',
				errorCode: 'budget_user',
				userId: member.id
			});
			const page = await loadBudgets(deps(), eventFor(admin));
			expect(page.budgets).toMatchObject([
				{
					scope: 'user',
					name: 'mia@example.org',
					limitMicroUsd: 1_000_000,
					spentMicroUsd: 1_500_000
				}
			]);
			expect(page.refusals[0]).toMatchObject({
				scope: 'user',
				role: 'tutor',
				limitMicroUsd: 1_000_000,
				spentMicroUsd: 1_500_000,
				who: 'mia@example.org'
			});
		});
	});

	describe('usage', () => {
		it('sums tokens and cost per slot, provider and day for the month asked for', async () => {
			const at = new Date('2025-03-10T10:00:00Z');
			for (const [role, cost] of [
				['author', 400],
				['author', 100],
				['tutor', 50]
			] as const) {
				await insertLlmCall(database.db, {
					role,
					provider: 'mistral',
					model: 'big',
					promptId: 'p',
					promptVersion: 1,
					inputTokens: 10,
					outputTokens: 5,
					costMicroUsd: cost,
					latencyMs: 1,
					repairRounds: 0,
					status: 'ok',
					createdAt: at
				});
			}
			const page = await loadUsage(deps(), eventFor(admin, {}, '?month=2025-03'));
			expect(page.month).toBe('2025-03');
			expect(page.total).toMatchObject({
				calls: 3,
				inputTokens: 30,
				outputTokens: 15,
				costMicroUsd: 550
			});
			expect(page.roles).toMatchObject([
				{ role: 'author', calls: 2, costMicroUsd: 500 },
				{ role: 'tutor', calls: 1, costMicroUsd: 50 }
			]);
			expect(page.providers).toMatchObject([{ label: 'Mistral', calls: 3 }]);
			expect(page.rows[0]).toMatchObject({ day: '2025-03-10' });
			const filtered = await loadUsage(
				deps(),
				eventFor(admin, {}, '?month=2025-03&role=tutor&sort=-costMicroUsd')
			);
			expect(filtered.rows.map((row) => row.role)).toEqual(['tutor']);
			expect(filtered.table.total).toBe(1);
			// Per person and per course: the call of the test above has neither, so these are empty.
			expect(page.people).toEqual([]);
			expect(page.courses).toEqual([]);
			const other = await loadUsage(deps(), eventFor(admin, {}, '?month=2024-01'));
			expect(other.rows).toEqual([]);
		});
	});

	describe('jobs', () => {
		async function failedRun(kind = 'system.selftest'): Promise<JobRun> {
			const { run } = await insertJobRun(database.db, {
				kind,
				queue: 'schedule',
				entityType: 'system',
				entityId: crypto.randomUUID(),
				inputHash: crypto.randomUUID(),
				input: { schema_version: 1, token: 'learner-wrote-this', steps: 1, stepMs: 0 }
			});
			await markJobRunFailed(database.db, run.id, 'boom happened');
			return (await getJobRun(database.db, run.id)) as JobRun;
		}

		it('lists the runs without their input, filtered by state', async () => {
			const run = await failedRun();
			const page = await loadJobs(deps(), eventFor(admin, {}, '?status=failed'));
			expect(page.jobs.map((job) => job.id)).toContain(run.id);
			expect(page.jobs.every((job) => job.status === 'failed')).toBe(true);
			expect(JSON.stringify(page)).not.toContain('learner-wrote-this');
			expect(page.counts.failed).toBeGreaterThan(0);
			expect(page.kinds).toContain('system.selftest');
		});

		it('retry a failed run only, and the retry is audited', async () => {
			enqueued.length = 0;
			const run = await failedRun();
			const done = await retryJobAction(deps(), eventFor(admin, { id: run.id }));
			expect(done).toMatchObject({ form: 'retry', done: true, kind: 'system.selftest' });
			expect(enqueued).toHaveLength(1);
			expect(enqueued[0]).toMatchObject({
				kind: 'system.selftest',
				target: { entityId: run.entityId }
			});
			// The version marker of the stored input is not part of the input the definition reads.
			expect(JSON.stringify(enqueued[0]?.input)).not.toContain('schema_version');
			const entries = (await listAuditEntries(database.db, { action: 'job.retry' })).items;
			expect(entries).toHaveLength(1);

			const queued = (
				await insertJobRun(database.db, {
					kind: 'system.selftest',
					queue: 'schedule',
					entityType: 'system',
					entityId: crypto.randomUUID(),
					inputHash: crypto.randomUUID(),
					input: { schema_version: 1 }
				})
			).run;
			const refused = await retryJobAction(deps(), eventFor(admin, { id: queued.id }));
			expect(refused).toMatchObject({ status: 409, data: { problem: 'not_failed' } });
			expect(enqueued).toHaveLength(1);
		});
	});
});
