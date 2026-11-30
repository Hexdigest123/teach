import { listCoursesOwnedBy } from '@teach/db';
import { demoCourseTitle, seedProofCourse } from '@teach/proofs/tasks';
import { text, type Command } from '../command';
import { Failure, UsageError } from '../errors';
import { accountFor, addressArgument } from './shared';

export const seedProofs: Command = {
	path: ['seed', 'm8-proofs'],
	summary: 'Create a small course with one proof skill for an account.',
	usage: '--owner <email>',
	description: [
		'Creates a course with a free-text proof task judged by a rubric, and the ordering, gaps and',
		'find-the-error tasks that are made from its reference proof. The account becomes the owner.',
		'A second run for the same account is refused.'
	].join('\n'),
	options: {
		owner: { type: 'string', value: 'email', description: 'The account that owns the course.' }
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const owner = text(values, 'owner');
		if (owner === undefined) throw new UsageError('--owner <email> is needed.');
		const person = await accountFor(ctx, addressArgument(owner));
		const db = ctx.db();
		const owned = await listCoursesOwnedBy(db, person.id);
		if (owned.some((course) => course.title === demoCourseTitle)) {
			throw new Failure(`${person.email} owns the course "${demoCourseTitle}" already.`);
		}
		const { course, structuredItemIds } = await seedProofCourse(db, person.id);
		ctx.out(
			`Created "${course.title}" with a proof task and ${structuredItemIds.length} structured tasks.`
		);
		ctx.out(`Write the proof at /courses/${course.id}/study/proof`);
		return 0;
	}
};
