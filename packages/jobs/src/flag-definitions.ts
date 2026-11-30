import { z } from 'zod';
import { defineJob } from './definition';

/**
 * The rebuild of one learner's skill state after an accepted appeal (docs/05): the state is
 * derived again from the log, whose verdicts the appeal corrected. Keyed by the flag, so that an
 * accepted appeal is rebuilt once however often it is enqueued.
 */
export const flagsRecompute = defineJob({
	kind: 'flags.recompute',
	queue: 'verdict',
	entityType: 'item_flag',
	input: z.object({ courseId: z.uuid(), userId: z.uuid(), flagId: z.uuid() }),
	retry: { attempts: 3, delayMs: 2_000 }
});
