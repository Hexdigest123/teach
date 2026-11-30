import { REDIS_URL } from '$app/env/private';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { authorDeps } from '../author/services.ts';
import { getDb } from '../connections.ts';
import type { FlagDeps } from './review.ts';

let system: JobSystem | undefined;

function jobSystem(): JobSystem {
	system ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions });
	return system;
}

/** The authoring dependencies, and the queue of the rebuild after an accepted appeal. */
export function flagDeps(): FlagDeps {
	return {
		...authorDeps(),
		enqueueRecompute: async ({ courseId, userId, flagId }) => {
			await jobSystem().enqueue(
				'flags.recompute',
				{ courseId, userId, flagId },
				{ entityId: flagId, courseId, userId }
			);
		}
	};
}

export async function closeFlagQueue(): Promise<void> {
	const open = system;
	system = undefined;
	await open?.close();
}
