import type { selftest } from '@teach/jobs';
import type { InputOf } from '@teach/jobs';
import type { JobHandler } from '../handler';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Steps of equal length with a progress event after each, then the commit. */
export const selftestHandler: JobHandler<InputOf<typeof selftest>> = async (context) => {
	const { steps, stepMs } = context.input;
	for (let step = 1; step <= steps; step += 1) {
		await sleep(stepMs);
		await context.progress(step, steps);
	}
	await context.commit();
};
