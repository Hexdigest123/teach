import { providerKinds } from '@teach/db';
import type { ModelRole, ProviderKind, ReasoningEffort } from './types';

/**
 * The keys of the two hosted providers, read from the environment. Mistral is required;
 * Anthropic is optional, and its choices exist only while its key is set.
 */
export interface ProviderKeys {
	mistral: string;
	anthropic?: string;
}

/** Reads the keys from an environment that `parseEnv` has checked. Never logs them. */
export function providerKeysFromEnv(env: {
	MISTRAL_API_KEY?: string;
	ANTHROPIC_API_KEY?: string;
}): ProviderKeys {
	return {
		mistral: env.MISTRAL_API_KEY ?? '',
		...(env.ANTHROPIC_API_KEY ? { anthropic: env.ANTHROPIC_API_KEY } : {})
	};
}

/** The names of the providers, the same in every language. */
export const providerLabels: Readonly<Record<ProviderKind, string>> = {
	mistral: 'Mistral',
	anthropic: 'Anthropic'
};

export function hasKey(keys: ProviderKeys, provider: ProviderKind): boolean {
	return provider === 'mistral' ? keys.mistral !== '' : (keys.anthropic ?? '') !== '';
}

/** The providers a role can use: embeddings exist only at Mistral. */
export function providersFor(role: ModelRole): readonly ProviderKind[] {
	return role === 'embed' ? ['mistral'] : providerKinds;
}

/** The providers a role can use now, with the keys of this environment. */
export function availableProviders(keys: ProviderKeys, role: ModelRole): ProviderKind[] {
	return providersFor(role).filter((provider) => hasKey(keys, provider));
}

export interface SlotDefault {
	provider: ProviderKind;
	model: string;
	params: { reasoningEffort?: ReasoningEffort };
}

/**
 * What a role uses when the admin set nothing, so that the app works with only a Mistral key
 * (reasons per role in docs/04). Mistral Large 4 always reasons; at its default depth it thought
 * for up to ten minutes per call while drafting a course and the provider dropped such calls, so
 * the drafting and judging roles ask for low effort. The formaliser and the page reader keep the
 * default depth. The ingest package needs the 1024 dimensions of mistral-embed.
 */
export const defaultSlots: Readonly<Record<ModelRole, SlotDefault>> = {
	author: { provider: 'mistral', model: 'mistral-large-4', params: { reasoningEffort: 'low' } },
	validator: { provider: 'mistral', model: 'mistral-large-4', params: { reasoningEffort: 'low' } },
	tutor: { provider: 'mistral', model: 'mistral-small-2603', params: {} },
	explainer: { provider: 'mistral', model: 'mistral-small-2603', params: {} },
	grader: { provider: 'mistral', model: 'mistral-large-4', params: { reasoningEffort: 'low' } },
	vision: { provider: 'mistral', model: 'mistral-large-4', params: {} },
	formaliser: { provider: 'mistral', model: 'mistral-large-4', params: {} },
	embed: { provider: 'mistral', model: 'mistral-embed', params: {} }
};

/**
 * Where the slot in use comes from. `fallback`: the admin chose a provider whose key is not
 * set (or that cannot serve the role), so the built-in default serves the role until it is.
 */
export type SlotSource = 'stored' | 'default' | 'fallback';

export interface EffectiveSlot {
	provider: ProviderKind;
	model: string;
	params: unknown;
	source: SlotSource;
}

/** The slot a role uses: the stored one when its provider can serve it, else the default. */
export function effectiveSlot(
	role: ModelRole,
	stored: { provider: ProviderKind; model: string; params: unknown } | undefined,
	keys: ProviderKeys
): EffectiveSlot {
	const fallback = defaultSlots[role];
	const usable =
		stored !== undefined &&
		providersFor(role).includes(stored.provider) &&
		hasKey(keys, stored.provider);
	if (stored && usable) {
		return {
			provider: stored.provider,
			model: stored.model,
			params: stored.params,
			source: 'stored'
		};
	}
	return {
		provider: fallback.provider,
		model: fallback.model,
		params: { schema_version: 1, ...fallback.params },
		source: stored ? 'fallback' : 'default'
	};
}
