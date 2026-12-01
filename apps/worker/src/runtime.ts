import type { Db } from '@teach/db';
import type { AnyJobDefinition, QueueName } from '@teach/jobs';
import { publishJobEvent } from '@teach/jobs/events';
import { redisOptionsFromUrl } from '@teach/jobs/connection';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { JobHandler } from './handler';
import { jsonLogger, type Logger } from './log';
import { createProcessor } from './process';

export interface WorkerOptions {
	db: Db;
	redisUrl: string;
	definitions: Readonly<Record<string, AnyJobDefinition>>;
	handlers: Readonly<Record<string, JobHandler<never> | undefined>>;
	/** Jobs run at once, per queue. */
	concurrency?: number;
	/**
	 * Queues that run more jobs at once than `concurrency`: those whose jobs spend most of their
	 * time waiting for a model batch, which holds no connection and no transaction.
	 */
	queueConcurrency?: Partial<Record<QueueName, number>>;
	/** Called first when the worker closes, to let jobs that wait on something long go. */
	beforeClose?: () => void;
	/** The prefix of the BullMQ keys in Redis. */
	prefix?: string;
	/**
	 * A running job renews its lock at half of this; a job whose worker died stops renewing, and
	 * is taken over by another worker once the lock has run out and a stalled-job check finds it.
	 */
	lockDurationMs?: number;
	stalledIntervalMs?: number;
	/** How long `close` waits for running jobs before it lets go of them. */
	shutdownTimeoutMs?: number;
	log?: Logger;
}

export interface RunningWorker {
	/** Finishes the jobs that run, stops taking new ones and closes the connections it opened. */
	close(): Promise<void>;
	/** Resolves once the workers listen. */
	ready: Promise<void>;
	/** How many rows were put back into the queue at the start. */
	recovered: Promise<number>;
}

export const defaultConcurrency = 4;

export function startWorker(options: WorkerOptions): RunningWorker {
	const log = options.log ?? jsonLogger;
	const connection = redisOptionsFromUrl(options.redisUrl);
	const prefix = options.prefix ?? 'bull';
	const system: JobSystem = createJobSystem({
		db: options.db,
		redisUrl: options.redisUrl,
		definitions: options.definitions,
		prefix
	});
	const events = new Redis(options.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });
	events.on('error', () => {});

	const process = createProcessor({
		db: options.db,
		definitions: options.definitions,
		handlers: options.handlers,
		log,
		publish: (run, type, data) =>
			publishJobEvent(events, { userId: run.userId, courseId: run.courseId }, type, data, () =>
				log.error('event_publish_failed', { jobRunId: run.id })
			)
	});

	const queueNames = [
		...new Set(Object.values(options.definitions).map((definition) => definition.queue))
	];
	const workers = queueNames.map((name: QueueName) => {
		// BullMQ renews the lock of a running job every lockDuration / 2 for as long as the
		// processor's promise is pending, so a job that waits hours for a batch keeps its lock
		// without anything of ours; only a worker that dies stops renewing.
		const worker = new Worker(name, (job, token) => process(job, token), {
			connection,
			prefix,
			concurrency: options.queueConcurrency?.[name] ?? options.concurrency ?? defaultConcurrency,
			lockDuration: options.lockDurationMs ?? 30_000,
			stalledInterval: options.stalledIntervalMs ?? 30_000,
			// A job that stalls is one whose worker died. It starts again; more than this many
			// deaths in a row are a job that kills its worker, and it fails.
			maxStalledCount: 3
		});
		worker.on('error', (error) => log.error('worker_error', { queue: name, error: error.name }));
		worker.on('stalled', (jobId) => log.error('job_stalled', { queue: name, jobRunId: jobId }));
		return worker;
	});

	const recovered = system.recover().then((count) => {
		if (count > 0) log.info('jobs_recovered', { count });
		return count;
	});
	const ready = Promise.all([recovered, ...workers.map((worker) => worker.waitUntilReady())]).then(
		() => log.info('worker_ready', { queues: queueNames.join(',') })
	);

	let closing: Promise<void> | undefined;
	const close = () => {
		closing ??= (async () => {
			options.beforeClose?.();
			const timeout = options.shutdownTimeoutMs ?? 25_000;
			const graceful = Promise.all(workers.map((worker) => worker.close()));
			let timer: ReturnType<typeof setTimeout> | undefined;
			const expired = new Promise<'expired'>((resolve) => {
				timer = setTimeout(() => resolve('expired'), timeout);
			});
			const result = await Promise.race([graceful.then(() => 'done' as const), expired]);
			clearTimeout(timer);
			if (result === 'expired') {
				// The jobs that still run are let go of; their locks run out and another worker takes them.
				log.error('shutdown_timeout', { afterMs: timeout });
				await Promise.all(workers.map((worker) => worker.close(true)));
			}
			await system.close();
			events.disconnect();
		})();
		return closing;
	};

	return { close, ready, recovered };
}
