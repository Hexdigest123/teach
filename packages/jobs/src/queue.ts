import {
	getJobRun,
	insertJobRun,
	listUnfinishedJobRuns,
	requeueFailedJobRun,
	type Db,
	type JobRun,
	type JobStatus
} from '@teach/db';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { redisOptionsFromUrl } from './connection';
import type { AnyJobDefinition } from './definition';
import { publishJobEvent, type JobEventData } from './events';
import { inputHash } from './hash';
import { queueNames, type QueueName } from './queues';

export interface JobSystemOptions {
	db: Db;
	redisUrl: string;
	/** Every kind that may be enqueued or recovered, by kind. */
	definitions: Readonly<Record<string, AnyJobDefinition>>;
	/** The prefix of the BullMQ keys in Redis; `bull` unless a test needs keys of its own. */
	prefix?: string;
}

export interface EnqueueTarget {
	/** The thing the work is about; with the kind and the input it is the idempotency key. */
	entityId: string;
	courseId?: string | null;
	/** The person whose event channel hears of the job. */
	userId?: string | null;
}

export type EnqueueOutcome =
	/** A new run was queued, or a failed one was put back. */
	| 'queued'
	/** The same work is queued or running already. */
	| 'pending'
	/** The same work has succeeded; nothing is repeated. */
	| 'done';

export interface EnqueueResult {
	jobRunId: string;
	outcome: EnqueueOutcome;
	status: JobStatus;
}

export interface JobSystem {
	enqueue(kind: string, input: unknown, target: EnqueueTarget): Promise<EnqueueResult>;
	/**
	 * Puts every unfinished job_run row that has no job in the queue back into it. Run when the
	 * worker starts: it is how work survives a loss of Redis, and an enqueue that died between
	 * its two writes.
	 */
	recover(): Promise<number>;
	queue(name: QueueName): Queue;
	close(): Promise<void>;
}

export const jobAttemptsOptions = (definition: AnyJobDefinition) => ({
	attempts: definition.retry.attempts,
	backoff: { type: 'exponential' as const, delay: definition.retry.delayMs }
});

export function jobEventData(run: JobRun, done: number | null = null, total: number | null = null) {
	const data: JobEventData = {
		jobRunId: run.id,
		kind: run.kind,
		entityType: run.entityType,
		entityId: run.entityId,
		courseId: run.courseId,
		status: run.status as JobEventData['status'],
		attempt: run.attemptCount,
		done,
		total
	};
	return data;
}

export function createJobSystem(options: JobSystemOptions): JobSystem {
	const { db, definitions } = options;
	const prefix = options.prefix ?? 'bull';
	const connection = redisOptionsFromUrl(options.redisUrl);
	const queues = new Map<QueueName, Queue>();
	let events: Redis | undefined;

	const queue = (name: QueueName): Queue => {
		let found = queues.get(name);
		if (found === undefined) {
			found = new Queue(name, { connection, prefix });
			// A lost connection is reported here and retried by BullMQ.
			found.on('error', () => {});
			queues.set(name, found);
		}
		return found;
	};

	const eventsRedis = (): Redis => {
		if (events === undefined) {
			events = new Redis(options.redisUrl, { maxRetriesPerRequest: 2, lazyConnect: true });
			events.on('error', () => {});
		}
		return events;
	};

	const definitionOf = (kind: string): AnyJobDefinition => {
		const definition = Object.hasOwn(definitions, kind) ? definitions[kind] : undefined;
		if (definition === undefined) throw new Error(`unknown job kind ${kind}`);
		return definition;
	};

	/** Adds the job of a row to its queue. The row's id is the job's id, so a second add changes nothing. */
	const addToQueue = async (run: JobRun, definition: AnyJobDefinition): Promise<void> => {
		await queue(definition.queue).add(
			run.kind,
			{ jobRunId: run.id },
			{
				jobId: run.id,
				removeOnComplete: true,
				removeOnFail: true,
				...jobAttemptsOptions(definition)
			}
		);
	};

	return {
		queue,

		async enqueue(kind, input, target) {
			const definition = definitionOf(kind);
			const parsed: unknown = definition.input.parse(input);
			const { run, created } = await insertJobRun(db, {
				kind,
				queue: definition.queue,
				courseId: target.courseId ?? null,
				userId: target.userId ?? null,
				entityType: definition.entityType,
				entityId: target.entityId,
				inputHash: inputHash(parsed),
				input: { schema_version: 1, ...(parsed as object) }
			});

			if (run.status === 'succeeded')
				return { jobRunId: run.id, outcome: 'done', status: run.status };

			let current = run;
			if (run.status === 'failed') {
				const again = await requeueFailedJobRun(db, run.id);
				if (again === undefined) {
					// Someone else put it back first.
					const latest = (await getJobRun(db, run.id)) ?? run;
					return { jobRunId: run.id, outcome: 'pending', status: latest.status as JobStatus };
				}
				current = again;
			} else if (!created) {
				// The same work is under way. A row whose job is gone from the queue is put back.
				const present = await queue(definition.queue).getJob(run.id);
				if (present !== undefined || run.status === 'running') {
					return { jobRunId: run.id, outcome: 'pending', status: run.status as JobStatus };
				}
			}

			await addToQueue(current, definition);
			await publishJobEvent(
				eventsRedis(),
				{ userId: current.userId, courseId: current.courseId },
				'job.queued',
				jobEventData(current)
			);
			return { jobRunId: current.id, outcome: 'queued', status: 'queued' };
		},

		async recover() {
			let restored = 0;
			for (const run of await listUnfinishedJobRuns(db)) {
				const definition = Object.hasOwn(definitions, run.kind) ? definitions[run.kind] : undefined;
				if (definition === undefined) continue;
				const present = await queue(definition.queue).getJob(run.id);
				if (present !== undefined) continue;
				await addToQueue(run, definition);
				restored += 1;
			}
			return restored;
		},

		async close() {
			await Promise.all([...queues.values()].map((q) => q.close()));
			queues.clear();
			events?.disconnect();
			events = undefined;
		}
	};
}

export { queueNames };
