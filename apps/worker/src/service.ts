import { parseEnv } from '@teach/config';
import { createDb } from '@teach/db';
import { jsonLogger, type Logger } from './log';
import { startDailyJobs } from './schedule';
import { defaultConcurrency, startWorker, type WorkerOptions } from './runtime';

export type ServiceOptions = Omit<WorkerOptions, 'db' | 'redisUrl'>;

/**
 * The worker as a process: reads the environment, connects, starts the workers and stops
 * them on SIGTERM and SIGINT, after the jobs that run have finished. A second signal ends
 * the process at once. `main.ts` runs it with the jobs of the product; the tests with their own.
 */
export async function runWorkerService(options: ServiceOptions): Promise<void> {
	const env = parseEnv(process.env, ['DATABASE_URL', 'REDIS_URL', 'WORKER_CONCURRENCY']);
	const log: Logger = options.log ?? jsonLogger;
	const handle = createDb(env.DATABASE_URL);
	const worker = startWorker({
		concurrency: env.WORKER_CONCURRENCY ?? defaultConcurrency,
		...options,
		db: handle.db,
		redisUrl: env.REDIS_URL,
		log
	});

	// Only a worker that runs the jobs of the product asks for them; a test worker has its own.
	const daily = Object.hasOwn(options.definitions, 'handwriting.retention')
		? startDailyJobs({ db: handle.db, redisUrl: env.REDIS_URL, log })
		: undefined;

	let stopping = false;
	const stop = async (signal: string): Promise<void> => {
		if (stopping) {
			log.error('worker_forced', { signal });
			process.exit(1);
		}
		stopping = true;
		log.info('worker_stopping', { signal });
		try {
			await daily?.stop();
			await worker.close();
			await handle.close();
			log.info('worker_stopped');
			process.exit(0);
		} catch {
			log.error('worker_stop_failed');
			process.exit(1);
		}
	};

	process.on('SIGTERM', () => void stop('SIGTERM'));
	process.on('SIGINT', () => void stop('SIGINT'));
	// A rejection nobody handles would end the process in the middle of jobs; log it and carry on.
	process.on('unhandledRejection', (reason) =>
		log.error('unhandled_rejection', { error: reason instanceof Error ? reason.name : 'unknown' })
	);

	await worker.ready;
}
