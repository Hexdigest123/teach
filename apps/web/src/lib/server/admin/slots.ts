import {
	clearModelSlot,
	listModelSlots,
	modelRoles,
	providerKinds,
	setModelSlot,
	type ModelRole,
	type ProviderKind
} from '@teach/db';
import {
	availableProviders,
	createModelsDevSource,
	discoverModel,
	effectiveSlot,
	factNames,
	hasKey,
	parseFacts,
	priceFor,
	providerLabels,
	reasoningEfforts,
	reconcileFacts,
	testSlot,
	type DiscoveryResult,
	type DiscoveryServices,
	type ModelFacts,
	type RawFacts
} from '@teach/llm';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import {
	audit,
	refuse,
	text,
	type LlmAdminDeps,
	type LlmAdminEvent,
	type Problem
} from './llm-shared.ts';

const roleSchema = z.enum(modelRoles);
const providerSchema = z.enum(providerKinds);

/** The optional settings of a slot that the screen edits: the others are left as they are written. */
const paramsSchema = z.object({
	temperature: z.number().min(0).max(2).optional(),
	maxTokens: z.number().int().min(1).max(200_000).optional(),
	reasoningEffort: z.enum(reasoningEfforts).optional(),
	price: z.object({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0) }).optional()
});

function readParams(value: unknown) {
	const parsed = paramsSchema.safeParse(value);
	const record =
		typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
	return {
		...(parsed.success ? parsed.data : {}),
		facts: parseFacts(record.facts),
		anthropicVersion:
			typeof record.anthropicVersion === 'string' ? record.anthropicVersion : undefined
	};
}

let ownDiscovery: DiscoveryServices | undefined;

/** The catalogue and the fetch settings; real ones without a cache when the caller gave none. */
function discoveryOf(deps: LlmAdminDeps): DiscoveryServices {
	if (deps.discovery) return deps.discovery();
	ownDiscovery ??= { modelsDev: createModelsDevSource() };
	return ownDiscovery;
}

/**
 * The provider of a role with its key, ready for a call to its own endpoint; a problem when the
 * role cannot use the provider or its key is not set.
 */
function providerFor(deps: LlmAdminDeps, role: ModelRole, provider: ProviderKind) {
	const keys = deps.keys();
	if (!availableProviders(keys, role).includes(provider)) {
		return { problem: 'provider_unavailable' as Problem };
	}
	return {
		provider,
		apiKey: (provider === 'mistral' ? keys.mistral : keys.anthropic) ?? '',
		baseUrl: deps.baseUrls?.[provider] ?? null
	};
}

/**
 * Every role with the model that serves it: the admin's slot, or the built-in default when the
 * role is unset or its provider has no key. Whether a key is set is shown; a key never is.
 */
export async function loadSlots(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const keys = deps.keys();
	const byRole = new Map((await listModelSlots(deps.db)).map((slot) => [slot.role, slot]));
	return {
		keys: { mistral: hasKey(keys, 'mistral'), anthropic: hasKey(keys, 'anthropic') },
		backgroundMode: deps.backgroundMode?.() ?? 'live',
		slots: modelRoles.map((role) => {
			const stored = byRole.get(role);
			const slot = effectiveSlot(role, stored, keys);
			const params = readParams(slot.params);
			return {
				role,
				source: slot.source,
				provider: slot.provider,
				providerLabel: providerLabels[slot.provider],
				model: slot.model,
				/** What the admin chose, also when the default serves the role instead. */
				stored: stored
					? { providerLabel: providerLabels[stored.provider], model: stored.model }
					: null,
				/** The providers the role can be put on now: Anthropic only with its key. */
				providers: availableProviders(keys, role).map((kind) => ({
					value: kind,
					label: providerLabels[kind]
				})),
				temperature: params.temperature ?? null,
				maxTokens: params.maxTokens ?? null,
				reasoningEffort: params.reasoningEffort ?? null,
				price: params.price ?? null,
				facts: params.facts,
				// A model with no price is logged at cost 0: the screen says so.
				priced: priceFor(slot.provider, slot.model, params.price) !== undefined,
				updatedAt: stored?.updatedAt.toISOString() ?? null
			};
		})
	};
}

export type SlotForm = 'save' | 'clear' | 'test' | 'discover';

/** What the page learns of a test call: the words and numbers, never the model's text. */
export type SlotTestOutcome =
	| { ok: true; model: string; latencyMs: number; costMicroUsd: number; repairRounds: number }
	| {
			ok: false;
			reason: string;
			code?: string;
			scope?: string;
			limitMicroUsd?: number;
			spentMicroUsd?: number;
	  };

function number(data: FormData, name: string): number | undefined | 'invalid' {
	const raw = text(data, name, 24).replace(',', '.');
	if (raw === '') return undefined;
	const value = Number(raw);
	return Number.isFinite(value) ? value : 'invalid';
}

const positiveInteger = (value: number | undefined | 'invalid'): number | undefined | 'invalid' =>
	value === undefined || value === 'invalid'
		? value
		: Number.isInteger(value) && value > 0
			? value
			: 'invalid';

const flagNames = ['vision', 'tools', 'structuredOutput', 'embeddings'] as const;

/** A yes or no that the form can leave open, as the model's page may not say. */
function flag(data: FormData, name: string): boolean | undefined | 'invalid' {
	const value = text(data, name, 3);
	if (value === '') return undefined;
	return value === 'yes' ? true : value === 'no' ? false : 'invalid';
}

/** The facts the page showed, with their sources, as the form carries them. */
function shownFacts(data: FormData, stored: ModelFacts): ModelFacts {
	const raw = data.get('facts');
	if (typeof raw !== 'string') return stored;
	try {
		return parseFacts(JSON.parse(raw.slice(0, 20_000)));
	} catch {
		return {};
	}
}

/** Sets which model serves a role, with its optional limits and its price per million tokens. */
export async function saveSlotAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const role = roleSchema.safeParse(text(data, 'role'));
	const provider = providerSchema.safeParse(text(data, 'provider'));
	const model = text(data, 'model', 200);
	if (!role.success || !provider.success || model === '') return refuse('save', 'invalid_form');
	if (providerFor(deps, role.data, provider.data).problem) {
		return refuse('save', 'provider_unavailable', { role: role.data });
	}

	const temperature = number(data, 'temperature');
	const maxTokens = number(data, 'maxTokens');
	const inputPrice = number(data, 'inputPerMTok');
	const outputPrice = number(data, 'outputPerMTok');
	const contextWindow = positiveInteger(number(data, 'contextWindow'));
	const maxOutput = positiveInteger(number(data, 'maxOutput'));
	const flags = flagNames.map((name) => [name, flag(data, name)] as const);
	if (
		[temperature, maxTokens, inputPrice, outputPrice, contextWindow, maxOutput].includes(
			'invalid'
		) ||
		flags.some(([, value]) => value === 'invalid')
	) {
		return refuse('save', 'invalid_form', { role: role.data });
	}
	if ((inputPrice === undefined) !== (outputPrice === undefined)) {
		return refuse('save', 'invalid_form', { role: role.data });
	}
	const params = paramsSchema.safeParse({
		temperature,
		maxTokens,
		reasoningEffort: text(data, 'reasoningEffort', 10) || undefined,
		price:
			inputPrice === undefined || outputPrice === undefined
				? undefined
				: { inputPerMTok: inputPrice, outputPerMTok: outputPrice }
	});
	if (!params.success) return refuse('save', 'invalid_form', { role: role.data });

	const previous = (await listModelSlots(deps.db)).find((slot) => slot.role === role.data);
	const stored = readParams(previous?.params);
	// A value still as the page showed it keeps its source; a typed one is manual from now on.
	const typed: RawFacts = {};
	if (typeof contextWindow === 'number') typed.contextWindow = contextWindow;
	if (typeof maxOutput === 'number') typed.maxOutput = maxOutput;
	for (const [name, value] of flags) if (typeof value === 'boolean') typed[name] = value;
	if (params.data.price) typed.price = params.data.price;
	const facts = reconcileFacts(shownFacts(data, stored.facts), typed);
	await setModelSlot(deps.db, {
		role: role.data,
		provider: provider.data,
		model,
		params: {
			schema_version: 1,
			...params.data,
			...(stored.anthropicVersion && provider.data === 'anthropic'
				? { anthropicVersion: stored.anthropicVersion }
				: {}),
			facts
		}
	});
	await audit(deps, event, admin, {
		action: 'model_slot.set',
		entityType: 'model_slot',
		entityId: role.data,
		detail: {
			provider: provider.data,
			model,
			previousProvider: previous?.provider ?? null,
			previousModel: previous?.model ?? null,
			params: params.data,
			factSources: Object.fromEntries(
				factNames.flatMap((name) => (facts[name] ? [[name, facts[name].source]] : []))
			)
		}
	});
	return { form: 'save', done: true, role: role.data } as const;
}

/** Removes the admin's choice for a role: the built-in default serves it from then on. */
export async function clearSlotAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const role = roleSchema.safeParse(text(data, 'role'));
	if (!role.success) return refuse('clear', 'invalid_form');
	const previous = (await listModelSlots(deps.db)).find((slot) => slot.role === role.data);
	if (!previous) return refuse('clear', 'not_found', { role: role.data });
	await clearModelSlot(deps.db, role.data);
	await audit(deps, event, admin, {
		action: 'model_slot.clear',
		entityType: 'model_slot',
		entityId: role.data,
		detail: { previousProvider: previous.provider, previousModel: previous.model }
	});
	return { form: 'clear', done: true, role: role.data } as const;
}

/**
 * One small structured call through the slot, the same path as every real call; it is logged
 * and costs what a call costs. The result tells what happened, never what the model wrote.
 */
export async function testSlotAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const role = roleSchema.safeParse(text(data, 'role'));
	if (!role.success) return refuse('test', 'invalid_form');
	const result = await testSlot(deps.gateway(), role.data, { userId: admin.id });
	await audit(deps, event, admin, {
		action: 'model_slot.test',
		entityType: 'model_slot',
		entityId: role.data,
		detail: { ok: result.ok, reason: result.ok ? null : result.reason }
	});
	let outcome: SlotTestOutcome;
	if (result.ok) {
		outcome = {
			ok: true,
			model: result.model,
			latencyMs: result.latencyMs,
			costMicroUsd: result.costMicroUsd,
			repairRounds: result.repairRounds
		};
	} else if (result.reason === 'budget_reached') {
		outcome = {
			ok: false,
			reason: result.reason,
			scope: result.scope,
			limitMicroUsd: result.limitMicroUsd,
			spentMicroUsd: result.spentMicroUsd
		};
	} else if (result.reason === 'provider_error') {
		outcome = { ok: false, reason: result.reason, code: result.code };
	} else {
		outcome = { ok: false, reason: result.reason };
	}
	return { form: 'test', done: true, role: role.data, outcome } as const;
}

/** What the page learns of a discovery: ids, facts with their sources and the state of both sources. */
export type DiscoveryOutcome = Pick<
	DiscoveryResult,
	'models' | 'listed' | 'endpoint' | 'modelsDev' | 'facts'
>;

/**
 * Asks the provider's own endpoint what it knows of its models, and models.dev for what the
 * endpoint did not say. It changes nothing: the page fills its fields and the admin saves. A
 * failing source is a state in the answer, never an error, and never blocks a save. Like the test
 * call it needs an admin, no step-up, and is audited.
 */
export async function discoverSlotAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const role = roleSchema.safeParse(text(data, 'role'));
	const provider = providerSchema.safeParse(text(data, 'provider'));
	const model = text(data, 'model', 200);
	if (!role.success || !provider.success) return refuse('discover', 'invalid_form');
	const ready = providerFor(deps, role.data, provider.data);
	if (ready.problem) return refuse('discover', ready.problem);

	let current: ModelFacts = {};
	const raw = data.get('facts');
	if (typeof raw === 'string') {
		try {
			current = parseFacts(JSON.parse(raw.slice(0, 20_000)));
		} catch {
			current = {};
		}
	}
	const result = await discoverModel(discoveryOf(deps), {
		kind: ready.provider,
		baseUrl: ready.baseUrl,
		apiKey: ready.apiKey,
		model,
		current
	});
	await audit(deps, event, admin, {
		action: 'model_slot.discover',
		entityType: 'model_slot',
		entityId: role.data,
		detail: {
			provider: ready.provider,
			model,
			listed: result.listed,
			models: result.models.length,
			endpoint: result.endpoint.status === 'ok' ? 'ok' : result.endpoint.code,
			modelsDev:
				result.modelsDev.status === 'failed' ? result.modelsDev.code : result.modelsDev.status
		}
	});
	const outcome: DiscoveryOutcome = {
		models: result.models.slice(0, 500),
		listed: result.listed,
		endpoint: result.endpoint,
		modelsDev: result.modelsDev,
		facts: result.facts
	};
	return { form: 'discover', done: true, provider: ready.provider, model, outcome } as const;
}
