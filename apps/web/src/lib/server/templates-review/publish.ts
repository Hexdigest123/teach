import { REDIS_URL } from '$app/env/private';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { getDb } from '../connections.ts';

let system: JobSystem | undefined;

/** The queue the web app puts the follow-up work of a review in. Opened when the first one needs it. */
export function reviewJobs(): JobSystem {
	system ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions });
	return system;
}

export async function closeReviewJobs(): Promise<void> {
	const open = system;
	system = undefined;
	await open?.close();
}
