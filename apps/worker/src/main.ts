import { jobDefinitions } from '@teach/jobs';
import { handlers } from './handlers';
import { runWorkerService } from './service';

// The worker process: `bun run worker`. It consumes the queues of docs/04 and writes what it
// does to job_run.
await runWorkerService({ definitions: jobDefinitions, handlers });
