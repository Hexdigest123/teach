import { parseEnv } from '@teach/config';
import { jobDefinitions } from '@teach/jobs';
import { handlers } from './handlers';
import { backgroundModeFromEnvironment, interruptBackgroundWaits } from './handlers/gateway';
import { startReminderTicker } from './handlers/reminder-ticker';
import { runWorkerService } from './service';

/**
 * With batches, a job of ingestion or of the factory spends most of its time waiting for the
 * provider, holding nothing but a promise; more of them run at once so that their requests share
 * batches and a waiting course does not hold up the next.
 */
const BATCH_QUEUE_CONCURRENCY = 16;

// The worker process: `bun run worker`. It consumes the queues of docs/04 and writes what it
// does to job_run. It does not start without the Mistral key, which every model role can use.
parseEnv(process.env, [
	'MISTRAL_API_KEY',
	'ANTHROPIC_API_KEY',
	'AI_BACKGROUND_MODE',
	'AI_LIVE_CONCURRENCY'
]);
await runWorkerService({
	definitions: jobDefinitions,
	handlers,
	queueConcurrency:
		backgroundModeFromEnvironment() === 'batch'
			? {
					ingest: BATCH_QUEUE_CONCURRENCY,
					generate: BATCH_QUEUE_CONCURRENCY,
					validate: BATCH_QUEUE_CONCURRENCY
				}
			: undefined,
	beforeClose: interruptBackgroundWaits
});
// The daily reminder: one sweep for every quarter of an hour (NTF-2).
startReminderTicker();
