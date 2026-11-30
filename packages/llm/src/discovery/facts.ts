/** Where a stored fact of a model came from. A manual one is never overwritten by a refresh. */
export const factSources = ['endpoint', 'models.dev', 'manual'] as const;
export type FactSource = (typeof factSources)[number];

export const numberFacts = ['contextWindow', 'maxOutput'] as const;
export const flagFacts = ['vision', 'tools', 'structuredOutput', 'embeddings'] as const;
export const factNames = [...numberFacts, ...flagFacts, 'price'] as const;
export type FactName = (typeof factNames)[number];

export interface PriceFact {
	inputPerMTok: number;
	outputPerMTok: number;
}

export interface FactValues {
	contextWindow: number;
	maxOutput: number;
	vision: boolean;
	tools: boolean;
	structuredOutput: boolean;
	embeddings: boolean;
	price: PriceFact;
}

/** What one source says of a model: a fact it does not supply is absent, not false. */
export type RawFacts = Partial<FactValues>;

export type Sourced<T> = { value: T; source: FactSource };
export type ModelFacts = { [K in FactName]?: Sourced<FactValues[K]> };

function sameValue(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b);
}

/** The facts that a source supplied, each marked with the source. */
export function mark(raw: RawFacts, source: FactSource): ModelFacts {
	const out: Record<string, Sourced<unknown>> = {};
	for (const name of factNames) {
		if (raw[name] !== undefined) out[name] = { value: raw[name], source };
	}
	return out;
}

/** The facts that an endpoint did not supply and that no manual entry covers: what models.dev may fill. */
export function gaps(current: ModelFacts | undefined, endpoint: RawFacts): FactName[] {
	return factNames.filter(
		(name) => endpoint[name] === undefined && current?.[name]?.source !== 'manual'
	);
}

/**
 * Merges a refresh into what is stored. A manual fact stays. Otherwise the endpoint wins, then
 * models.dev fills what the endpoint did not supply, and a fact that neither supplies stays as it
 * was. `modelsDev` is only read for the facts in `gaps`.
 */
export function mergeFacts(
	current: ModelFacts | undefined,
	endpoint: RawFacts,
	modelsDev: RawFacts | undefined
): ModelFacts {
	const out: Record<string, Sourced<unknown>> = {};
	for (const name of factNames) {
		const existing = current?.[name];
		if (existing?.source === 'manual') out[name] = existing;
		else if (endpoint[name] !== undefined)
			out[name] = { value: endpoint[name], source: 'endpoint' };
		else if (modelsDev?.[name] !== undefined)
			out[name] = { value: modelsDev[name], source: 'models.dev' };
		else if (existing) out[name] = existing;
	}
	return out;
}

/**
 * The facts of a saved form. `typed` holds what the fields hold now (absent: empty), `shown` what
 * the page showed with its sources. A field whose value is still the shown one keeps its source;
 * a changed or new value is manual; an emptied field is gone.
 */
export function reconcileFacts(shown: ModelFacts | undefined, typed: RawFacts): ModelFacts {
	const out: Record<string, Sourced<unknown>> = {};
	for (const name of factNames) {
		const value = typed[name];
		if (value === undefined) continue;
		const before = shown?.[name];
		out[name] = before && sameValue(before.value, value) ? before : { value, source: 'manual' };
	}
	return out;
}

/** The facts as the slot's stored metadata reads them back: unknown names and bad values are dropped. */
export function parseFacts(value: unknown): ModelFacts {
	const out: Record<string, Sourced<unknown>> = {};
	if (typeof value !== 'object' || value === null) return {};
	const record = value as Record<string, unknown>;
	for (const name of factNames) {
		const entry = record[name];
		if (typeof entry !== 'object' || entry === null) continue;
		const { value: fact, source } = entry as { value?: unknown; source?: unknown };
		if (!factSources.includes(source as FactSource)) continue;
		if ((numberFacts as readonly string[]).includes(name)) {
			if (typeof fact === 'number' && Number.isInteger(fact) && fact > 0)
				out[name] = { value: fact, source: source as FactSource };
		} else if ((flagFacts as readonly string[]).includes(name)) {
			if (typeof fact === 'boolean') out[name] = { value: fact, source: source as FactSource };
		} else if (typeof fact === 'object' && fact !== null) {
			const { inputPerMTok, outputPerMTok } = fact as Record<string, unknown>;
			if (
				typeof inputPerMTok === 'number' &&
				typeof outputPerMTok === 'number' &&
				inputPerMTok >= 0 &&
				outputPerMTok >= 0 &&
				Number.isFinite(inputPerMTok) &&
				Number.isFinite(outputPerMTok)
			) {
				out[name] = { value: { inputPerMTok, outputPerMTok }, source: source as FactSource };
			}
		}
	}
	return out;
}
