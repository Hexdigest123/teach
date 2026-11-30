import type { GatePorts } from '@teach/core';
import { findCourse, type Db } from '@teach/db';
import {
	ModelFailure,
	createGatePorts,
	runFactoryCourse,
	runGenerateSkill,
	runValidateTemplate,
	runVariants,
	type FactoryContext
} from '@teach/factory';
import type { Enqueue, ModelGateway } from '@teach/ingest';
import { type InputOf, type jobDefinitions } from '@teach/jobs';
import { UnrecoverableError } from 'bullmq';
import type { JobContext, JobHandlers } from '../handler';
import { checkDepsFromEnvironment } from './study-check';

/** What the factory handlers need from the outside. The tests bring their own. */
export interface FactoryRuntime {
	/** The gateway and the queue for a database. Made once per database. */
	forDb: (db: Db) => { gateway: ModelGateway; enqueue: Enqueue };
	/** The verifier and the runner. The validator model is added per call. */
	ports: () => GatePorts;
}

type FactoryKind =
	'factory.course' | 'factory.generate-skill' | 'factory.validate-template' | 'factory.variants';

/**
 * A budget that is reached and a slot that is not set up end the job at once, in a state that a
 * later run resumes (what was made stays, only what is missing is planned again); anything else is
 * retried by the queue, a service that did not answer included.
 */
export function translate(error: unknown): unknown {
	if (error instanceof ModelFailure && error.kind !== 'transient')
		return new UnrecoverableError(error.message);
	return error;
}

export function createFactoryHandlers(
	runtime: FactoryRuntime
): Pick<JobHandlers<typeof jobDefinitions>, FactoryKind> {
	function handler<Kind extends FactoryKind>(
		run: (ctx: FactoryContext, input: InputOf<(typeof jobDefinitions)[Kind]>) => Promise<unknown>
	) {
		return async (context: JobContext<InputOf<(typeof jobDefinitions)[Kind]>>): Promise<void> => {
			const input = context.input as { courseId: string };
			const course = await findCourse(context.db, input.courseId);
			if (course === undefined) {
				await context.commit();
				return;
			}
			const { gateway, enqueue } = runtime.forDb(context.db);
			const ctx: FactoryContext = {
				db: context.db,
				courseId: course.id,
				locale: course.locale,
				userId: context.run.userId,
				jobRunId: context.run.id,
				gateway,
				ports: runtime.ports(),
				enqueue,
				clock: () => Date.now(),
				progress: (done, total) => context.progress(done, total)
			};
			try {
				await run(ctx, context.input);
			} catch (error) {
				throw translate(error);
			}
			await context.commit();
		};
	}
	return {
		'factory.course': handler<'factory.course'>((ctx) => runFactoryCourse(ctx)),
		'factory.generate-skill': handler<'factory.generate-skill'>(runGenerateSkill),
		'factory.validate-template': handler<'factory.validate-template'>(runValidateTemplate),
		'factory.variants': handler<'factory.variants'>(runVariants)
	};
}

/** The runtime of the worker process: the gateway and the queue of the ingestion, the verifier and the runner of the environment. */
export function defaultFactoryRuntime(ingest: {
	forDb: (db: Db) => { gateway: ModelGateway; enqueue: Enqueue };
}): FactoryRuntime {
	return {
		forDb: (db) => ingest.forDb(db),
		ports() {
			const { verifier, runner } = checkDepsFromEnvironment();
			if (runner === undefined) throw new Error('The runner is not configured (RUNNER_URL).');
			return createGatePorts({ verifier, runner });
		}
	};
}
