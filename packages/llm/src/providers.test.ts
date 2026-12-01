import { modelRoles } from '@teach/db';
import { describe, expect, it } from 'vitest';
import {
	availableProviders,
	defaultSlots,
	effectiveSlot,
	providerKeysFromEnv,
	type ProviderKeys
} from './providers';

const mistralOnly: ProviderKeys = { mistral: 'mk' };
const both: ProviderKeys = { mistral: 'mk', anthropic: 'ak' };

describe('the fixed providers', () => {
	it('reads the keys from the environment, an empty Anthropic key counting as unset', () => {
		expect(providerKeysFromEnv({ MISTRAL_API_KEY: 'mk', ANTHROPIC_API_KEY: '' })).toEqual({
			mistral: 'mk'
		});
		expect(providerKeysFromEnv({ MISTRAL_API_KEY: 'mk', ANTHROPIC_API_KEY: 'ak' })).toEqual(both);
	});

	it('offers Anthropic only with its key, and never for embeddings', () => {
		expect(availableProviders(mistralOnly, 'tutor')).toEqual(['mistral']);
		expect(availableProviders(both, 'tutor')).toEqual(['mistral', 'anthropic']);
		expect(availableProviders(both, 'embed')).toEqual(['mistral']);
	});

	it('has a Mistral default for every role, with the agreed models and efforts', () => {
		for (const role of modelRoles) expect(defaultSlots[role].provider).toBe('mistral');
		expect(defaultSlots.author).toMatchObject({
			model: 'mistral-large-4',
			params: { reasoningEffort: 'low' }
		});
		expect(defaultSlots.formaliser).toEqual({
			provider: 'mistral',
			model: 'mistral-large-4',
			params: {}
		});
		expect(defaultSlots.vision.model).toBe('mistral-large-4');
		expect(defaultSlots.tutor.model).toBe('mistral-small-2603');
		expect(defaultSlots.embed.model).toBe('mistral-embed');
	});

	it('uses the stored slot when its provider has a key, and the default otherwise', () => {
		const stored = { provider: 'anthropic' as const, model: 'claude-x', params: { a: 1 } };
		expect(effectiveSlot('tutor', stored, both)).toEqual({ ...stored, source: 'stored' });
		expect(effectiveSlot('tutor', stored, mistralOnly)).toEqual({
			provider: 'mistral',
			model: 'mistral-small-2603',
			params: { schema_version: 1 },
			source: 'fallback'
		});
		expect(effectiveSlot('embed', stored, both).source).toBe('fallback');
		expect(effectiveSlot('grader', undefined, both)).toEqual({
			provider: 'mistral',
			model: 'mistral-large-4',
			params: { schema_version: 1, reasoningEffort: 'low' },
			source: 'default'
		});
	});
});
