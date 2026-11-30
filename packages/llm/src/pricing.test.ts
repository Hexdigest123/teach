import { describe, expect, it } from 'vitest';
import { costMicroUsd, priceFor } from './pricing';

describe('pricing', () => {
	it('prefers a slot override, then the most specific table entry', () => {
		expect(priceFor('anthropic', 'claude-opus-5-5')).toEqual({
			inputPerMTok: 4,
			outputPerMTok: 20
		});
		expect(priceFor('anthropic', 'claude-opus-5')).toEqual({ inputPerMTok: 5, outputPerMTok: 25 });
		expect(priceFor('mistral', 'mistral-small-latest')?.inputPerMTok).toBe(0.15);
		const override = { inputPerMTok: 1, outputPerMTok: 2 };
		expect(priceFor('anthropic', 'claude-opus-5-5', override)).toBe(override);
	});

	it('does not know a model of another provider kind or an unlisted one', () => {
		expect(priceFor('openai_compatible', 'claude-opus-5-5')).toBeUndefined();
		expect(priceFor('mistral', 'something-new')).toBeUndefined();
	});

	it('costs micro dollars: dollars per million tokens is micro dollars per token, rounded up', () => {
		const price = { inputPerMTok: 2, outputPerMTok: 10 };
		expect(costMicroUsd({ inputTokens: 1_000, outputTokens: 500 }, price)).toBe(7_000);
		expect(
			costMicroUsd({ inputTokens: 1, outputTokens: 0 }, { inputPerMTok: 0.1, outputPerMTok: 0 })
		).toBe(1);
		expect(costMicroUsd({ inputTokens: 0, outputTokens: 0 }, price)).toBe(0);
		expect(costMicroUsd({ inputTokens: 10, outputTokens: 10 }, undefined)).toBe(0);
	});
});
