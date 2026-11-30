import { loadCourseSettings, runRecomputeJob } from '@teach/db';
import type { flagsRecompute, InputOf } from '@teach/jobs';
import type { JobHandler } from '../handler';

/**
 * Rebuilds the skill state of the learner of an appealed attempt from the log, after the editor
 * accepted the appeal and the verdicts were corrected. The rebuild reads the log and the policy
 * only, so running it again changes nothing.
 */
export const flagsRecomputeHandler: JobHandler<InputOf<typeof flagsRecompute>> = async (
	context
) => {
	const { courseId, userId } = context.input;
	await runRecomputeJob(context.db, {
		courseId,
		userId,
		mode: 'rebuild',
		settingsFor: (id) => loadCourseSettings(context.db, courseId, id)
	});
	await context.commit();
};
