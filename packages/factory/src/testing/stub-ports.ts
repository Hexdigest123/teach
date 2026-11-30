import type { GatePorts } from '@teach/core';
import { createGateway } from '@teach/llm';
import { memoryStore } from '@teach/llm/testing';
import { createGateModels } from '../models';
import { connectServices } from '../ports';
import { stubFactoryAdapter, type StubFactoryOptions } from './stub-factory';
import type { RunningServices } from './services';

/** A gateway over the stub providers: the real gateway, with slots, schema checks and a call log. */
export function stubGateway(options: StubFactoryOptions = {}) {
	const store = memoryStore({ slots: { author: {}, validator: {}, embed: {}, vision: {} } });
	const adapter = stubFactoryAdapter(options);
	return { gateway: createGateway({ store, adapterFor: () => adapter }), store };
}

/** The ports of the gates over the real verifier and runner, and the stub validator model. */
export async function stubPorts(
	services: RunningServices,
	options: StubFactoryOptions = {}
): Promise<GatePorts> {
	const { gateway } = stubGateway(options);
	const models = createGateModels(gateway, {
		userId: null,
		courseId: '00000000-0000-4000-8000-000000000000',
		jobRunId: null,
		entityId: '00000000-0000-4000-8000-000000000000'
	});
	return connectServices(
		{ verifierUrl: services.verifierUrl, runnerUrl: services.runnerUrl },
		models
	);
}
