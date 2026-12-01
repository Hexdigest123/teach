import { listModelSlots, modelRoles, type Db, type ProviderKind } from '@teach/db';
import { defaultBaseUrls, effectiveSlot, providerLabels, type ProviderKeys } from '@teach/llm';
import { requireUser, type GuardEvent } from '../auth/guard.ts';

/** The kinds of data a provider can receive, named for the page. */
export type DataKind = 'course_material' | 'answer_text' | 'handwriting_photos';

/** What each model slot is given: the kinds of data it reads, nothing about who the person is. */
const slotData: Record<string, readonly DataKind[]> = {
	author: ['course_material'],
	validator: ['course_material'],
	embed: ['course_material'],
	tutor: ['answer_text'],
	explainer: ['answer_text'],
	grader: ['answer_text'],
	formaliser: ['answer_text'],
	vision: ['handwriting_photos']
};

export type Region = 'eu' | 'outside_eu';

/** Where a provider processes data: Mistral in the EU, Anthropic outside. */
export function regionOf(kind: ProviderKind): Region {
	return kind === 'mistral' ? 'eu' : 'outside_eu';
}

/**
 * Which providers and models process what: the model that serves each role, the admin's slot or
 * the built-in default. Visible to every signed-in person. No key leaves this function: only the
 * host of the fixed address of each provider is shown.
 */
export async function loadTransparency(db: Db, keys: ProviderKeys, event: GuardEvent) {
	requireUser(event);
	const stored = new Map((await listModelSlots(db)).map((slot) => [slot.role, slot]));
	const slots = modelRoles.map((role) => ({
		role,
		...effectiveSlot(role, stored.get(role), keys)
	}));
	const entries = (['mistral', 'anthropic'] as const)
		.map((kind) => ({
			label: providerLabels[kind],
			kind,
			region: regionOf(kind),
			host: new URL(defaultBaseUrls[kind]).host,
			slots: slots
				.filter((slot) => slot.provider === kind)
				.map((slot) => ({
					role: slot.role,
					model: slot.model,
					data: slotData[slot.role] ?? []
				}))
		}))
		.filter((provider) => provider.slots.length > 0);
	return {
		providers: entries,
		allInEu: entries.every((entry) => entry.region === 'eu'),
		none: entries.length === 0
	};
}
