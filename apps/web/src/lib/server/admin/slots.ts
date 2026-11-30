import {
	clearModelSlot,
	findProvider,
	listModelSlots,
	listProviders,
	listProvidersWithKey,
	LlmQueryError,
	modelRoles,
	setModelSlot,
	type ModelRole
} from '@teach/db';
import {
	createModelsDevSource,
	discoverModel,
	factNames,
	isPrivateHost,
	listEndpointModels,
	mistralPreset,
	parseFacts,
	priceFor,
	reasoningEfforts,
	reconcileFacts,
	slotPresets,
	testSlot,
	type DiscoveryResult,
	type DiscoveryServices,
	type EndpointModel,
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
const providerIdSchema = z.uuid();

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
 * The provider with its key read, ready for a call to its own endpoint. A private address is
 * allowed only when the stored base URL is one, which the admin approved when adding it.
 */
async function providerForDiscovery(deps: LlmAdminDeps, id: string) {
	const row = (await listProvidersWithKey(deps.db)).find((provider) => provider.id === id);
	if (!row) return { problem: 'not_found' as Problem };
	let keyring;
	try {
		keyring = deps.keyring();
	} catch {
		return { problem: 'no_master_key' as Problem };
	}
	let apiKey: string;
	try {
		apiKey = keyring.decrypt(row.apiKeyCiphertext, row.keyVersion);
	} catch {
		return { problem: 'key_unreadable' as Problem };
	}
	let allowPrivate: boolean;
	try {
		allowPrivate = row.baseUrl !== null && isPrivateHost(new URL(row.baseUrl).hostname);
	} catch {
		allowPrivate = false;
	}
	return { row, apiKey, allowPrivate };
}

function servicesFor(deps: LlmAdminDeps, allowPrivate: boolean): DiscoveryServices {
	const services = discoveryOf(deps);
	return { ...services, fetchOptions: { ...services.fetchOptions, allowPrivate } };
}

export async function loadSlots(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const [slots, providers] = await Promise.all([listModelSlots(deps.db), listProviders(deps.db)]);
	const byRole = new Map(slots.map((slot) => [slot.role, slot]));
	const providerById = new Map(providers.map((provider) => [provider.id, provider]));
	return {
		providers: providers.map((provider) => ({
			id: provider.id,
			label: provider.label,
			kind: provider.kind,
			enabled: provider.enabled
		})),
		presets: slotPresets.map((preset) => ({
			id: preset.id,
			kind: preset.kind,
			version: preset.version,
			checked: preset.checked
		})),
		slots: modelRoles.map((role) => {
			const slot = byRole.get(role);
			if (!slot) return { role, set: false as const };
			const provider = providerById.get(slot.providerId);
			const params = readParams(slot.params);
			return {
				role,
				set: true as const,
				providerId: slot.providerId,
				providerLabel: provider?.label ?? null,
				providerEnabled: provider?.enabled ?? false,
				model: slot.model,
				temperature: params.temperature ?? null,
				maxTokens: params.maxTokens ?? null,
				reasoningEffort: params.reasoningEffort ?? null,
				price: params.price ?? null,
				facts: params.facts,
				// A model with no price is logged at cost 0: the screen says so.
				priced: provider ? priceFor(provider.kind, slot.model, params.price) !== undefined : false,
				updatedAt: slot.updatedAt.toISOString()
			};
		})
	};
}

export type SlotForm = 'save' | 'clear' | 'test' | 'discover' | 'preview' | 'apply';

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
	const providerId = providerIdSchema.safeParse(text(data, 'providerId'));
	const model = text(data, 'model', 200);
	if (!role.success || !providerId.success || model === '') return refuse('save', 'invalid_form');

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
	try {
		await setModelSlot(deps.db, {
			role: role.data,
			providerId: providerId.data,
			model,
			params: {
				schema_version: 1,
				...params.data,
				...(stored.anthropicVersion ? { anthropicVersion: stored.anthropicVersion } : {}),
				facts
			}
		});
	} catch (error) {
		if (error instanceof LlmQueryError && error.code === 'provider_not_found')
			return refuse('save', 'not_found', { role: role.data });
		throw error;
	}
	await audit(deps, event, admin, {
		action: 'model_slot.set',
		entityType: 'model_slot',
		entityId: role.data,
		detail: {
			providerId: providerId.data,
			model,
			previousProviderId: previous?.providerId ?? null,
			previousModel: previous?.model ?? null,
			params: params.data,
			factSources: Object.fromEntries(
				factNames.flatMap((name) => (facts[name] ? [[name, facts[name].source]] : []))
			)
		}
	});
	return { form: 'save', done: true, role: role.data } as const;
}

/** Leaves a role without a model. Calls for it then stop with `slot_unconfigured`. */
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
		detail: { previousProviderId: previous.providerId, previousModel: previous.model }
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
	const providerId = providerIdSchema.safeParse(text(data, 'providerId'));
	const model = text(data, 'model', 200);
	if (!providerId.success) return refuse('discover', 'invalid_form');
	const ready = await providerForDiscovery(deps, providerId.data);
	if (!ready.row) return refuse('discover', ready.problem);

	let current: ModelFacts = {};
	const raw = data.get('facts');
	if (typeof raw === 'string') {
		try {
			current = parseFacts(JSON.parse(raw.slice(0, 20_000)));
		} catch {
			current = {};
		}
	}
	const result = await discoverModel(servicesFor(deps, ready.allowPrivate), {
		kind: ready.row.kind,
		baseUrl: ready.row.baseUrl,
		apiKey: ready.apiKey,
		model,
		current
	});
	await audit(deps, event, admin, {
		action: 'model_slot.discover',
		entityType: 'provider',
		entityId: providerId.data,
		detail: {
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
	return { form: 'discover', done: true, providerId: providerId.data, model, outcome } as const;
}

export type PresetRow = {
	role: ModelRole;
	model: string;
	/** What the slot holds now; null when it is empty. */
	current: { providerLabel: string | null; model: string } | null;
	/** `same`: the slot already holds this provider and model, so there is nothing to write. */
	state: 'empty' | 'same' | 'different';
	/** Whether the provider's own list has the model; null when the list could not be read. */
	listed: boolean | null;
};

export type PresetPreview = {
	preset: string;
	version: string;
	checked: 'docs' | 'unverified';
	providerId: string;
	providerLabel: string;
	endpoint: DiscoveryResult['endpoint'];
	rows: PresetRow[];
};

function presetFor(id: string) {
	return slotPresets.find((preset) => preset.id === id);
}

/** The preset and the provider it would be applied to, or the problem. */
async function presetTarget(deps: LlmAdminDeps, data: FormData) {
	const preset = presetFor(text(data, 'preset', 40) || mistralPreset.id);
	const providerId = providerIdSchema.safeParse(text(data, 'providerId'));
	if (!preset || !providerId.success) return { problem: 'invalid_form' as Problem };
	const provider = await findProvider(deps.db, providerId.data);
	if (!provider) return { problem: 'not_found' as Problem };
	if (provider.kind !== preset.kind) return { problem: 'invalid_form' as Problem };
	return { preset, provider };
}

/**
 * What the preset would change, and nothing saved. Slots that are set are listed and are not
 * ticked; the model ids are checked against the provider's own list when it can be read.
 */
export async function previewPresetAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const data = await event.request.formData();
	const target = await presetTarget(deps, data);
	if (!target.provider) return refuse('preview', target.problem);
	const { preset, provider } = target;

	const [slots, providers] = await Promise.all([listModelSlots(deps.db), listProviders(deps.db)]);
	const labelOf = new Map(providers.map((entry) => [entry.id, entry.label]));
	let listed: Set<string> | null = null;
	let endpoint: DiscoveryResult['endpoint'];
	const ready = await providerForDiscovery(deps, provider.id);
	if (ready.row) {
		const result = await discoverModel(servicesFor(deps, ready.allowPrivate), {
			kind: ready.row.kind,
			baseUrl: ready.row.baseUrl,
			apiKey: ready.apiKey,
			model: ''
		});
		endpoint = result.endpoint;
		if (result.endpoint.status === 'ok') listed = new Set(result.models);
	} else {
		endpoint = { status: 'failed', code: ready.problem };
	}
	const rows: PresetRow[] = modelRoles.map((role) => {
		const model = preset.slots[role];
		const slot = slots.find((entry) => entry.role === role);
		return {
			role,
			model,
			current: slot
				? { providerLabel: labelOf.get(slot.providerId) ?? null, model: slot.model }
				: null,
			state: !slot
				? 'empty'
				: slot.providerId === provider.id && slot.model === model
					? 'same'
					: 'different',
			listed: listed ? listed.has(model) : null
		};
	});
	const preview: PresetPreview = {
		preset: preset.id,
		version: preset.version,
		checked: preset.checked,
		providerId: provider.id,
		providerLabel: provider.label,
		endpoint,
		rows
	};
	return { form: 'preview', done: true, preview } as const;
}

/**
 * Writes the ticked roles of the preset, and nothing else: a slot that is set and not ticked is
 * left as it is. The models come from the preset file, never from the form. Each written slot
 * gets the facts discovery finds, when it finds any; a failing source does not stop the write.
 */
export async function applyPresetAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const target = await presetTarget(deps, data);
	if (!target.provider) return refuse('apply', target.problem);
	const { preset, provider } = target;
	const roles = [...new Set(data.getAll('role'))]
		.map((value) => roleSchema.safeParse(value))
		.flatMap((parsed) => (parsed.success ? [parsed.data] : []));
	if (roles.length === 0) return refuse('apply', 'invalid_form');

	let list: EndpointModel[] = [];
	let services: DiscoveryServices | undefined;
	let apiKey = '';
	const ready = await providerForDiscovery(deps, provider.id);
	if (ready.row) {
		services = servicesFor(deps, ready.allowPrivate);
		apiKey = ready.apiKey;
		try {
			list = await listEndpointModels(
				{ kind: ready.row.kind, baseUrl: ready.row.baseUrl, apiKey },
				services.fetchOptions
			);
		} catch {
			list = [];
		}
	}
	const slots = await listModelSlots(deps.db);
	let withoutFacts = 0;
	for (const role of roles) {
		const model = preset.slots[role];
		let facts: ModelFacts = {};
		if (services) {
			try {
				facts = (
					await discoverModel(
						services,
						{ kind: provider.kind, baseUrl: provider.baseUrl, apiKey, model },
						list
					)
				).facts;
			} catch {
				facts = {};
			}
		}
		if (Object.keys(facts).length === 0) withoutFacts += 1;
		const previous = slots.find((slot) => slot.role === role);
		await setModelSlot(deps.db, {
			role,
			providerId: provider.id,
			model,
			params: {
				schema_version: 1,
				...(facts.price ? { price: facts.price.value } : {}),
				...preset.params?.[role],
				facts
			}
		});
		await audit(deps, event, admin, {
			action: 'model_slot.set',
			entityType: 'model_slot',
			entityId: role,
			detail: {
				providerId: provider.id,
				model,
				previousProviderId: previous?.providerId ?? null,
				previousModel: previous?.model ?? null,
				preset: `${preset.id}@${preset.version}`
			}
		});
	}
	return { form: 'apply', done: true, applied: roles, withoutFacts } as const;
}
