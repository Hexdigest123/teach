import { parseEnv } from '@teach/config';
import { jobDefinitions } from '@teach/jobs';
import { handlers } from './handlers';
import { startReminderTicker } from './handlers/reminder-ticker';
import { runWorkerService } from './service';

// The worker process: `bun run worker`. It consumes the queues of docs/04 and writes what it
// does to job_run. It does not start without the Mistral key, which every model role can use.
parseEnv(process.env, ['MISTRAL_API_KEY', 'ANTHROPIC_API_KEY']);
await runWorkerService({ definitions: jobDefinitions, handlers });
// The daily reminder: one sweep for every quarter of an hour (NTF-2).
startReminderTicker();
