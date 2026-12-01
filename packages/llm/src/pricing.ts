import type { ProviderKind, Usage } from './types';

/** US dollars per million tokens, which is the same number as micro dollars per token. */
export interface Price {
	inputPerMTok: number;
	outputPerMTok: number;
}

interface PriceEntry extends Price {
	kind: ProviderKind;
	/** A model id, or the start of one when it ends with `*`. */
	model: string;
}

/**
 * List prices, taken from the providers' price pages and secondary summaries in
 * November 2026. They were not checked against a bill. An admin overrides a price per slot
 * with `params.price`, and that wins. The longest matching entry wins.
 */
export const defaultPrices: readonly PriceEntry[] = [
	{ kind: 'anthropic', model: 'claude-opus-5-5', inputPerMTok: 4, outputPerMTok: 20 },
	{ kind: 'anthropic', model: 'claude-opus-5', inputPerMTok: 5, outputPerMTok: 25 },
	{ kind: 'anthropic', model: 'claude-sonnet-5*', inputPerMTok: 2, outputPerMTok: 10 },
	{ kind: 'anthropic', model: 'claude-haiku-5-5', inputPerMTok: 0.1, outputPerMTok: 0.5 },
	{ kind: 'anthropic', model: 'claude-haiku-4-5*', inputPerMTok: 1, outputPerMTok: 5 },
	{ kind: 'anthropic', model: 'claude-fable-5-2', inputPerMTok: 8, outputPerMTok: 40 },
	{ kind: 'anthropic', model: 'claude-fable-5-1', inputPerMTok: 10, outputPerMTok: 50 },
	{ kind: 'mistral', model: 'mistral-large-*', inputPerMTok: 0.5, outputPerMTok: 1.5 },
	{ kind: 'mistral', model: 'mistral-small-*', inputPerMTok: 0.15, outputPerMTok: 0.6 }
];

function matches(entry: PriceEntry, kind: ProviderKind, model: string): number {
	if (entry.kind !== kind) return -1;
	if (entry.model.endsWith('*')) {
		const prefix = entry.model.slice(0, -1);
		return model.startsWith(prefix) ? prefix.length : -1;
	}
	return entry.model === model ? entry.model.length + 1 : -1;
}

/** The price of a model, or undefined when neither the slot nor the table knows it. */
export function priceFor(
	kind: ProviderKind,
	model: string,
	override?: Price,
	table: readonly PriceEntry[] = defaultPrices
): Price | undefined {
	if (override) return override;
	let best: PriceEntry | undefined;
	let bestLength = -1;
	for (const entry of table) {
		const length = matches(entry, kind, model);
		if (length > bestLength) {
			best = entry;
			bestLength = length;
		}
	}
	return best && { inputPerMTok: best.inputPerMTok, outputPerMTok: best.outputPerMTok };
}

/** The price of a request sent through a provider's batch endpoint: half the list price. */
export function batchPrice(price: Price): Price {
	return { inputPerMTok: price.inputPerMTok / 2, outputPerMTok: price.outputPerMTok / 2 };
}

/** Cost in micro dollars, rounded up so that many small calls never read as free. */
export function costMicroUsd(usage: Usage, price: Price | undefined): number {
	if (!price) return 0;
	return Math.ceil(
		usage.inputTokens * price.inputPerMTok + usage.outputTokens * price.outputPerMTok
	);
}
