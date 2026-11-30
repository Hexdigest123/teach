import type { jobDefinitions } from '@teach/jobs';
import type { JobHandlers } from '../handler';
import { explainHandler } from './explain';
import { selftestHandler } from './selftest';

/** The handler of every kind in `jobDefinitions`. A kind without one does not compile. */
export const handlers: JobHandlers<typeof jobDefinitions> = {
	'explain.attempt': explainHandler,
	'system.selftest': selftestHandler
};
