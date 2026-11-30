import { courseSettingsFor, rebuildGameOf, runRecomputeJob } from '@teach/db';
import type { courseRecompute, InputOf } from '@teach/jobs';
import type { JobHandler } from '../handler';

/**
 * Rebuilds the skill states of a course from the attempt log, one learner after the other, with
 * the exam date, the target retention and the graph of that learner. Safe to repeat: a rebuild of
 * the same log gives the same rows. The game tables of each learner (XP, streak, quests) are rebuilt
 * from the same log right after the skill states, so that both come from one rebuild. In mode `check` nothing is written, and a difference between
 * the stored rows and the log fails the job so that it is seen, and is never repaired silently.
 */
export const recomputeHandler: JobHandler<InputOf<typeof courseRecompute>> = async (context) => {
	const { courseId, userId, mode, policyVersion } = context.input;
	const result = await runRecomputeJob(context.db, {
		courseId,
		mode,
		...(userId === undefined ? {} : { userId }),
		...(policyVersion === undefined ? {} : { policyVersion }),
		settingsFor: (person) => courseSettingsFor(context.db, person, courseId),
		afterRebuild: async (person) => {
			await rebuildGameOf(context.db, person);
		}
	});
	await context.progress(result.users, result.users);
	if (result.inconsistent.length > 0) {
		throw new Error(
			`the stored skill states of ${result.inconsistent.length} of ${result.users} learners differ from the log`
		);
	}
	await context.commit();
};
