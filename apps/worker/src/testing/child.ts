import { silentLogger } from '../log';
import { runWorkerService } from '../service';
import { testDefinitions, testHandlers } from './definitions';

// A worker process for the tests, with the jobs of ./definitions. The test sets the prefix of
// the queue keys and the timing of the locks, so that a job of a killed worker is taken over
// in a second and not in half a minute.
await runWorkerService({
	definitions: testDefinitions,
	handlers: testHandlers,
	prefix: process.env.TEST_QUEUE_PREFIX,
	lockDurationMs: Number(process.env.TEST_LOCK_MS ?? 1000),
	stalledIntervalMs: Number(process.env.TEST_STALLED_MS ?? 500),
	log: silentLogger
});
console.log('ready');
