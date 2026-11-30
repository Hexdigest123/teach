import { listModelSlots, listProviders, type Db, type ProviderSummary } from '@teach/db';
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

export type Region = 'eu' | 'outside_eu' | 'unknown';

/** Where a provider of this kind processes data: Mistral in the EU, Anthropic outside, a router is not known. */
export function regionOf(kind: ProviderSummary['kind']): Region {
	if (kind === 'mistral') return 'eu';
	if (kind === 'anthropic') return 'outside_eu';
	return 'unknown';
}

function hostOf(baseUrl: string | null): string | null {
	if (baseUrl === null || !URL.canParse(baseUrl)) return null;
	return new URL(baseUrl).host;
}

/**
 * Which providers and models process what, read from the provider and slot tables of the
 * instance. Visible to every signed-in person. No key, no ciphertext and no address with
 * credentials leaves this function: the summary has no key, and the host of a base address is
 * shown without anything else.
 */
export async function loadTransparency(db: Db, event: GuardEvent) {
	requireUser(event);
	const [providers, slots] = await Promise.all([listProviders(db), listModelSlots(db)]);
	const entries = providers
		.filter((provider) => provider.enabled)
		.map((provider) => ({
			label: provider.label,
			kind: provider.kind,
			region: regionOf(provider.kind),
			host: hostOf(provider.baseUrl),
			slots: slots
				.filter((slot) => slot.providerId === provider.id)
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
