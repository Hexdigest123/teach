import type { ProviderKind } from '../types';
import { listEndpointModels, type EndpointModel } from './endpoints';
import { factNames, gaps, mergeFacts, type ModelFacts, type RawFacts } from './facts';
import type { ModelsDevSource } from './models-dev';
import { DiscoveryError, type SafeFetchOptions } from './net';

export interface DiscoveryRequest {
	kind: ProviderKind;
	/** Null for the hosted address of the kind; tests point it at a local mock. */
	baseUrl: string | null;
	apiKey: string;
	/** Empty: only the list of models is wanted. */
	model: string;
	/** What the screen shows now, with its sources; manual entries in it stay. */
	current?: ModelFacts;
}

export interface DiscoveryResult {
	/** The model ids the provider's endpoint lists. */
	models: string[];
	/** The endpoint listed the asked model. */
	listed: boolean;
	endpoint: { status: 'ok' } | { status: 'failed'; code: string };
	/** `not_needed`: the endpoint supplied every fact that was not manual, so models.dev was not asked. */
	modelsDev:
		| { status: 'not_asked' | 'not_needed' | 'used' | 'no_match' }
		| { status: 'failed'; code: string };
	facts: ModelFacts;
}

export interface DiscoveryServices {
	modelsDev: ModelsDevSource;
	fetchOptions?: SafeFetchOptions;
}

/**
 * Fills what a provider says of a model. The endpoint is asked first; models.dev is asked only
 * for the facts the endpoint did not supply, and only when there is one. Nothing here throws for
 * a failing endpoint or catalogue: each is a state of the result, and the facts stay as they were.
 */
export async function discoverModel(
	services: DiscoveryServices,
	request: DiscoveryRequest,
	prefetched?: EndpointModel[]
): Promise<DiscoveryResult> {
	let list: EndpointModel[] = [];
	let endpoint: DiscoveryResult['endpoint'] = { status: 'ok' };
	try {
		list =
			prefetched ??
			(await listEndpointModels(
				{ kind: request.kind, baseUrl: request.baseUrl, apiKey: request.apiKey },
				services.fetchOptions
			));
	} catch (error) {
		endpoint = { status: 'failed', code: error instanceof DiscoveryError ? error.code : 'network' };
	}
	const models = list.map((model) => model.id);
	const found = request.model === '' ? undefined : list.find((model) => model.id === request.model);
	if (request.model === '') {
		return {
			models,
			listed: false,
			endpoint,
			modelsDev: { status: 'not_asked' },
			facts: request.current ?? {}
		};
	}
	const supplied = found?.facts ?? {};
	const missing = gaps(request.current, supplied);
	let modelsDev: DiscoveryResult['modelsDev'] = { status: 'not_needed' };
	let fromCatalogue: RawFacts | undefined;
	if (missing.length > 0) {
		const result = await services.modelsDev.lookup(request.kind, request.model);
		if (result.status === 'found') {
			fromCatalogue = result.facts;
			modelsDev = { status: 'used' };
		} else {
			modelsDev = result.status === 'failed' ? result : { status: 'no_match' };
		}
	}
	// With the endpoint down, what an earlier lookup stored stays and models.dev only fills gaps:
	// a catalogue entry is not allowed to replace a fact that the provider itself had given.
	if (fromCatalogue && endpoint.status === 'failed' && request.current) {
		const fillOnly: RawFacts = {};
		for (const name of factNames) {
			if (request.current[name] === undefined && fromCatalogue[name] !== undefined)
				Object.assign(fillOnly, { [name]: fromCatalogue[name] });
		}
		fromCatalogue = fillOnly;
	}
	return {
		models,
		listed: found !== undefined,
		endpoint,
		modelsDev,
		facts: mergeFacts(request.current, supplied, fromCatalogue)
	};
}
