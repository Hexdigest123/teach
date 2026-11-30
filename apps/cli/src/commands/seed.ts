import { listCoursesOwnedBy } from '@teach/db';
import { m2CourseTitle, seedM2Course } from '@teach/db/seeds';
import { text, type Command } from '../command';
import { Failure, UsageError } from '../errors';
import { accountFor, addressArgument } from './shared';

export const seedM2: Command = {
	path: ['seed', 'm2-course'],
	summary: 'Create the hand-written course of the verification milestone for an account.',
	usage: '--owner <email>',
	description: [
		'Creates a course with five skills and twenty-one active tasks that cover every answer type:',
		'numbers, expressions, sets, matrices, derivations, choices, orderings, gaps and code.',
		'The account becomes the owner of the course. A second run for the same account is refused.'
	].join('\n'),
	options: {
		owner: {
			type: 'string',
			value: 'email',
			description: 'The account that owns the course.'
		}
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const owner = text(values, 'owner');
		if (owner === undefined) throw new UsageError('--owner <email> is needed.');
		const person = await accountFor(ctx, addressArgument(owner));
		const db = ctx.db();
		const owned = await listCoursesOwnedBy(db, person.id);
		if (owned.some((course) => course.title === m2CourseTitle)) {
			throw new Failure(`${person.email} owns the course "${m2CourseTitle}" already.`);
		}
		const { course, itemIds } = await seedM2Course(db, person.id);
		ctx.out(`Created "${course.title}" with ${itemIds.length} tasks.`);
		ctx.out(`Study it at /courses/${course.id}/study`);
		return 0;
	}
};
