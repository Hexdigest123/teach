import { courseSettingsFor, rebuildGameOf, runRecomputeJob, schema } from '@teach/db';
import { flag, text, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { Failure, UsageError } from '../errors';
import { printable } from '../format';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const skillsRecompute: Command = {
	path: ['skills', 'recompute'],
	summary: "Rebuild every learner's skill states from the attempt log under the course's policy.",
	usage: '[--course <id>] [--check] [--yes]',
	description: [
		'Derives the skill states and the review log of every learner of a course again from the',
		"attempt log, under the policy the course is judged under, and rebuilds each learner's game",
		'state from the same log. This is the recompute job after a change of policy; running it twice',
		'gives the same rows. Without --course it runs over every course.',
		'',
		'With --check nothing is written: it reports the learners whose stored states differ from the',
		'log or stand under another policy version, and fails when there is one.'
	].join('\n'),
	options: {
		course: { type: 'string', value: 'id', description: 'Only this course.' },
		check: { type: 'boolean', description: 'Report differences and write nothing.' },
		yes: yesOption
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const only = text(values, 'course');
		if (only !== undefined && !uuid.test(only)) {
			throw new UsageError(`--course is a course id, not "${printable(only)}".`);
		}
		const check = flag(values, 'check');
		const db = ctx.db();
		const courses = (
			await db
				.select({ id: schema.course.id, policyVersion: schema.course.policyVersion })
				.from(schema.course)
				.orderBy(schema.course.id)
		).filter((course) => only === undefined || course.id === only);
		if (only !== undefined && courses.length === 0)
			throw new Failure(`There is no course ${only}.`);

		if (!check) {
			await confirmChange(
				ctx,
				[
					`rebuild the skill states, the review log and the game state of every learner of ${courses.length} course(s) under each course's policy`
				],
				{ yes: flag(values, 'yes') }
			);
		}

		let learners = 0;
		let outOfStep = 0;
		for (const course of courses) {
			const result = await runRecomputeJob(db, {
				courseId: course.id,
				mode: check ? 'check' : 'rebuild',
				settingsFor: (userId) => courseSettingsFor(db, userId, course.id),
				...(check
					? {}
					: {
							afterRebuild: async (userId: string) => {
								await rebuildGameOf(db, userId);
							}
						})
			});
			learners += result.users;
			outOfStep += result.inconsistent.length;
			if (result.users === 0) continue;
			ctx.out(
				check
					? `${course.id} (policy ${course.policyVersion}): ${result.users} learners, ${result.inconsistent.length} out of step`
					: `${course.id} (policy ${course.policyVersion}): rebuilt ${result.rebuilt} learners`
			);
		}
		if (check) {
			ctx.out(`${outOfStep} of ${learners} learners in ${courses.length} courses are out of step.`);
			return outOfStep > 0 ? 1 : 0;
		}
		ctx.out(`Rebuilt ${learners} learners in ${courses.length} courses.`);
		return 0;
	}
};
