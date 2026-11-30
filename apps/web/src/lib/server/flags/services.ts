import { authorDeps } from '../author/services.ts';
import { reviewJobs } from '../templates-review/publish.ts';
import type { FlagDeps } from './review.ts';

/** The authoring dependencies, and the queue of the rebuild after an accepted appeal. */
export function flagDeps(): FlagDeps {
	return {
		...authorDeps(),
		enqueueRecompute: async ({ courseId, userId, flagId }) => {
			await reviewJobs().enqueue(
				'flags.recompute',
				{ courseId, userId, flagId },
				{ entityId: flagId, courseId, userId }
			);
		}
	};
}
