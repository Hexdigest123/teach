import { defineJob, defineJobs } from '@teach/jobs';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { JobHandlers } from '../handler';

// Jobs that exist for the tests of the worker. They are not in the registry of the product.

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Steps with progress, then an effect in the commit: one row in test_effect. */
export const effectJob = defineJob({
	kind: 'test.effect',
	queue: 'generate',
	entityType: 'test',
	input: z.object({
		token: z.string(),
		steps: z.number().int().default(3),
		stepMs: z.number().int().default(50)
	}),
	retry: { attempts: 3, delayMs: 100 }
});

/** Fails on its first `failures` attempts, then succeeds. */
export const flakyJob = defineJob({
	kind: 'test.flaky',
	queue: 'validate',
	entityType: 'test',
	input: z.object({ token: z.string(), failures: z.number().int() }),
	retry: { attempts: 3, delayMs: 100 }
});

export const testDefinitions = defineJobs(effectJob, flakyJob);

/** The table the effect writes to; the test makes it in its own database. */
export const createEffectTable = `create table if not exists test_effect (
	n bigserial primary key,
	job_run_id uuid not null
)`;

export const testHandlers: JobHandlers<typeof testDefinitions> = {
	'test.effect': async (context) => {
		const { steps, stepMs } = context.input;
		for (let step = 1; step <= steps; step += 1) {
			await sleep(stepMs);
			await context.progress(step, steps);
		}
		await context.commit(async (tx) => {
			await tx.execute(sql`insert into test_effect (job_run_id) values (${context.run.id})`);
		});
	},
	'test.flaky': async (context) => {
		if (context.attempt <= context.input.failures) throw new Error('flaky on purpose');
		await context.commit();
	}
};
