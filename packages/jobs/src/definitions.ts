import { z } from 'zod';
import { defineJob, defineJobs } from './definition';

/**
 * A job that does nothing useful and takes `steps` steps of `stepMs` each, reporting progress
 * after every one. It lets an operator, and the tests, see that the queue, the worker and the
 * event stream work end to end. `token` tells two runs apart.
 */
export const selftest = defineJob({
	kind: 'system.selftest',
	queue: 'schedule',
	entityType: 'system',
	input: z.object({
		token: z.string().min(1).max(64),
		steps: z.number().int().min(1).max(60).default(3),
		stepMs: z.number().int().min(0).max(10_000).default(100)
	}),
	retry: { attempts: 3, delayMs: 1_000 }
});

/**
 * The explanation that follows a verdict (CHK-6): the explainer slot writes it to `feedback`.
 * The same attempt and language is one row, so a second enqueue changes nothing. Enqueue it with
 * the learner as `userId`, so that their channel hears `job.succeeded` and fetches the text.
 */
export const explainAttempt = defineJob({
	kind: 'explain.attempt',
	queue: 'verdict',
	entityType: 'attempt',
	input: z.object({
		attemptId: z.uuid(),
		locale: z.enum(['de', 'en']).default('de')
	}),
	retry: { attempts: 3, delayMs: 2_000 }
});

/**
 * Every kind of job the product runs. Later milestones add theirs here (ingestion, generation,
 * validation, verdicts, mail) and a handler for each in apps/worker.
 */
export const jobDefinitions = defineJobs(selftest, explainAttempt);
export type JobKind = keyof typeof jobDefinitions;
