import {
	clearModelSlot,
	listModelSlots,
	listProviders,
	LlmQueryError,
	modelRoles,
	setModelSlot,
	type ModelRole
} from '@teach/db';
import { priceFor, testSlot } from '@teach/llm';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import { audit, refuse, text, type LlmAdminDeps, type LlmAdminEvent } from './llm-shared.ts';

const roleSchema = z.enum(modelRoles);
const providerIdSchema = z.uuid();

/** The optional settings of a slot that the screen edits: the others are left as they are written. */
const paramsSchema = z.object({
	temperature: z.number().min(0).max(2).optional(),
	maxTokens: z.number().int().min(1).max(200_000).optional(),
	price: z.object({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0) }).optional()
});

function readParams(value: unknown) {
	const parsed = paramsSchema.safeParse(value);
	return parsed.success ? parsed.data : {};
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
				price: params.price ?? null,
				// A model with no price is logged at cost 0: the screen says so.
				priced: provider ? priceFor(provider.kind, slot.model, params.price) !== undefined : false,
				updatedAt: slot.updatedAt.toISOString()
			};
		})
	};
}

export type SlotForm = 'save' | 'clear' | 'test';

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
	if ([temperature, maxTokens, inputPrice, outputPrice].includes('invalid')) {
		return refuse('save', 'invalid_form', { role: role.data });
	}
	if ((inputPrice === undefined) !== (outputPrice === undefined)) {
		return refuse('save', 'invalid_form', { role: role.data });
	}
	const params = paramsSchema.safeParse({
		temperature,
		maxTokens,
		price:
			inputPrice === undefined || outputPrice === undefined
				? undefined
				: { inputPerMTok: inputPrice, outputPerMTok: outputPrice }
	});
	if (!params.success) return refuse('save', 'invalid_form', { role: role.data });

	const previous = (await listModelSlots(deps.db)).find((slot) => slot.role === role.data);
	try {
		await setModelSlot(deps.db, {
			role: role.data,
			providerId: providerId.data,
			model,
			params: { schema_version: 1, ...params.data }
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
			params: params.data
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
	await clearModelSlot(deps.db, role.data as ModelRole);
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
