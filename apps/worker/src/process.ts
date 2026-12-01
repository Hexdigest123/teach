import {
	getJobRun,
	markJobRunFailed,
	markJobRunRetrying,
	markJobRunSucceeded,
	startJobRun,
	type Db,
	type JobRun
} from '@teach/db';
import type { AnyJobDefinition } from '@teach/jobs';
import { jobEventData } from '@teach/jobs/queue';
import type { JobEventData, JobEventType } from '@teach/jobs/events';
import { DelayedError, UnrecoverableError } from 'bullmq';
import type { JobContext, JobHandler } from './handler';
import type { Logger } from './log';

/** What the worker needs of a BullMQ job. */
export interface JobLike {
	data: { jobRunId: string };
	/** Attempts that failed before this one. */
	attemptsMade: number;
	opts: { attempts?: number };
	/** Puts the job back to wait until `timestamp`, without counting an attempt. */
	moveToDelayed?(timestamp: number, token?: string): Promise<void>;
}

/**
 * A job whose wait for a model batch was cut short by a shutdown. It is not a failure: the job
 * goes back to the queue without using up an attempt, and when it runs again it finds its
 * requests, answered or still waiting, in the store of the gateway. Known by its name, so that
 * this module needs nothing of the gateway.
 */
const isInterruptedWait = (error: unknown): boolean =>
	error instanceof Error && error.name === 'BatchWaitInterrupted';

/** How long a job whose wait was interrupted waits before another worker takes it up. */
const RESUME_DELAY_MS = 5_000;

export interface ProcessorDeps {
	db: Db;
	definitions: Readonly<Record<string, AnyJobDefinition>>;
	handlers: Readonly<Record<string, JobHandler<never> | undefined>>;
	/** Tells the channels of the job's person and course. A failure to tell never fails the job. */
	publish(run: JobRun, type: JobEventType, data: JobEventData): Promise<void>;
	log: Logger;
	now?: () => Date;
}

/** `Name: message` of whatever was thrown, without a stack. */
export function describeError(error: unknown): string {
	if (error instanceof Error) return `${error.name}: ${error.message}`;
	return 'A value that is not an error was thrown';
}

/**
 * The function BullMQ calls for every job. It reads the row of `job_run`, starts an attempt,
 * runs the handler, and writes how it ended; a job whose work has succeeded is not repeated.
 * Throws when the attempt failed, so that BullMQ retries with backoff; the last attempt, and
 * work that can never succeed, ends the row as failed.
 */
export function createProcessor(
	deps: ProcessorDeps
): (job: JobLike, token?: string) => Promise<void> {
	const now = deps.now ?? (() => new Date());
	const { db, log } = deps;

	return async (job, token) => {
		const { jobRunId } = job.data;
		const found = await getJobRun(db, jobRunId);
		if (found === undefined) throw new UnrecoverableError('the job_run row does not exist');

		const definition = Object.hasOwn(deps.definitions, found.kind)
			? deps.definitions[found.kind]
			: undefined;
		const handler = Object.hasOwn(deps.handlers, found.kind)
			? deps.handlers[found.kind]
			: undefined;
		if (definition === undefined || handler === undefined) {
			await markJobRunFailed(db, jobRunId, `No handler for ${found.kind}`, now());
			throw new UnrecoverableError(`no handler for ${found.kind}`);
		}

		const logFields = { jobRunId, kind: found.kind };

		if (found.status === 'succeeded') {
			// The row says it is done: an earlier run committed and died before it could tell
			// anyone, or the job was added twice. Nothing is repeated; the listeners hear it again.
			log.info('job_skipped', { ...logFields, reason: 'already_succeeded' });
			await deps.publish(found, 'job.succeeded', jobEventData(found));
			return;
		}
		if (found.status === 'failed') {
			log.info('job_skipped', { ...logFields, reason: 'failed_for_good' });
			return;
		}

		const run = await startJobRun(db, jobRunId, now());
		if (run === undefined) {
			log.info('job_skipped', { ...logFields, reason: 'finished_meanwhile' });
			return;
		}
		log.info('job_started', { ...logFields, attempt: run.attemptCount });
		await deps.publish(run, 'job.started', jobEventData(run));

		let committed = false;
		let applied = false;

		const { schema_version: _version, ...stored } = run.input;
		void _version;
		const parsed = definition.input.safeParse(stored);
		if (!parsed.success) {
			await markJobRunFailed(db, jobRunId, 'The stored input does not match the definition', now());
			const failed = (await getJobRun(db, jobRunId)) ?? run;
			await deps.publish(failed, 'job.failed', jobEventData(failed));
			throw new UnrecoverableError('the stored input does not match the definition');
		}

		const context: JobContext<unknown> = {
			run,
			input: parsed.data,
			attempt: run.attemptCount,
			db,
			progress: (done, total) => deps.publish(run, 'job.progress', jobEventData(run, done, total)),
			commit: async (effect) => {
				const changed = await db.transaction(async (tx) => {
					if (!(await markJobRunSucceeded(tx, jobRunId, now()))) return false;
					await effect?.(tx);
					return true;
				});
				committed = true;
				applied ||= changed;
				return changed;
			}
		};

		try {
			await (handler as JobHandler<unknown>)(context);
			if (!committed) await context.commit();
		} catch (error) {
			if (isInterruptedWait(error) && job.moveToDelayed && token !== undefined) {
				// The row stays `running`: the work goes on where it was once a worker takes it up.
				log.info('job_interrupted', { ...logFields, attempt: run.attemptCount });
				await job.moveToDelayed(now().getTime() + RESUME_DELAY_MS, token);
				throw new DelayedError();
			}
			const message = describeError(error);
			const attempts = job.opts.attempts ?? definition.retry.attempts;
			const last = error instanceof UnrecoverableError || job.attemptsMade + 1 >= attempts;
			if (last) {
				await markJobRunFailed(db, jobRunId, message, now());
			} else {
				await markJobRunRetrying(db, jobRunId, message);
			}
			const latest = (await getJobRun(db, jobRunId)) ?? run;
			// Work that had been committed before the error is not undone and not reported as failed.
			if (latest.status !== 'succeeded') {
				log.error(last ? 'job_failed' : 'job_retrying', {
					...logFields,
					attempt: run.attemptCount,
					error: message
				});
				await deps.publish(latest, last ? 'job.failed' : 'job.retrying', jobEventData(latest));
			}
			throw error;
		}

		if (applied) {
			const done = (await getJobRun(db, jobRunId)) ?? run;
			log.info('job_succeeded', { ...logFields, attempt: run.attemptCount });
			await deps.publish(done, 'job.succeeded', jobEventData(done));
		}
	};
}
