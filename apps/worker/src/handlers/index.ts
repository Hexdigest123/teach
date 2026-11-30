import type { jobDefinitions } from '@teach/jobs';
import type { JobHandlers } from '../handler';
import { selftestHandler } from './selftest';

/** The handler of every kind in `jobDefinitions`. A kind without one does not compile. */
export const handlers: JobHandlers<typeof jobDefinitions> = {
	'system.selftest': selftestHandler
};
