import { backfillPlan, enqueueBackfill } from '@teach/factory';
import type { Enqueue } from '@teach/ingest';
import { factoryUnits, factoryUnitsInput, jobDefinitions } from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import { findCourse, schema } from '@teach/db';
import { flag, text, yesOption, type Command } from '../command';
import { confirmChange } from '../confirm';
import { Failure, UsageError } from '../errors';
import { printable } from '../format';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const words = { practice: 'practice template', worked_example: 'worked example with steps' };

export const factoryBackfill: Command = {
	path: ['factory', 'backfill'],
	summary: 'Queue the practice templates and stepped worked examples that existing courses lack.',
	usage: '[--course <id>] [--check] [--yes]',
	description: [
		'Courses generated before practice templates and structured worked steps existed draw practice',
		'and relearning from their check items. This finds every approved skill that has no practice',
		'template, or no worked example with steps, and queues the generation job of that skill, which',
		'plans and writes what is missing (and anything else the planner finds missing). The worker',
		'runs it with the models of the course; this command asks no model itself.',
		'',
		'Running it again starts nothing new: a job waiting or done for the same material is not queued',
		'twice. Without --course it runs over every course. With --check nothing is queued: it lists the',
		'skills and fails when there is one.'
	].join('\n'),
	options: {
		course: { type: 'string', value: 'id', description: 'Only this course.' },
		check: { type: 'boolean', description: 'List what is missing and queue nothing.' },
		yes: yesOption
	},
	positionals: [],
	env: ['DATABASE_URL', 'REDIS_URL'],
	async run(ctx, { values }) {
		const only = text(values, 'course');
		if (only !== undefined && !uuid.test(only)) {
			throw new UsageError(`--course is a course id, not "${printable(only)}".`);
		}
		const check = flag(values, 'check');
		const db = ctx.db();
		const courses = (
			await db
				.select({
					id: schema.course.id,
					ownerId: schema.course.ownerId,
					deletedAt: schema.course.deletedAt
				})
				.from(schema.course)
				.orderBy(schema.course.id)
		).filter((course) => course.deletedAt === null && (only === undefined || course.id === only));
		if (only !== undefined && courses.length === 0)
			throw new Failure(`There is no course ${only}.`);

		const plans = [];
		for (const course of courses) {
			const plan = await backfillPlan(db, course.id);
			if (plan.length === 0) continue;
			plans.push({ course, plan });
			for (const entry of plan) {
				ctx.out(
					`${course.id} ${printable(entry.slug)}: ${entry.missing.map((m) => words[m]).join(', ')}`
				);
			}
		}
		const skills = plans.reduce((sum, entry) => sum + entry.plan.length, 0);
		if (check) {
			ctx.out(`${skills} skills in ${plans.length} of ${courses.length} courses lack units.`);
			return skills > 0 ? 1 : 0;
		}
		if (skills === 0) {
			ctx.out(`Nothing to queue in ${courses.length} courses.`);
			return 0;
		}
		await confirmChange(
			ctx,
			[
				`queue the generation of ${skills} skills in ${plans.length} courses (the worker asks the models)`
			],
			{ yes: flag(values, 'yes') }
		);
		const system = createJobSystem({
			db,
			redisUrl: ctx.env.REDIS_URL!,
			definitions: jobDefinitions
		});
		const enqueue: Enqueue = async (kind, input, target) => ({
			outcome: (await system.enqueue(kind, input, target)).outcome
		});
		const totals = { queued: 0, pending: 0, done: 0 };
		try {
			for (const { course, plan } of plans) {
				const counts = await enqueueBackfill(enqueue, course, plan);
				totals.queued += counts.queued;
				totals.pending += counts.pending;
				totals.done += counts.done;
			}
		} finally {
			await system.close();
		}
		ctx.out(
			`Queued ${totals.queued}, already queued ${totals.pending}, already done ${totals.done}.`
		);
		return 0;
	}
};

export const factoryUnitsCommand: Command = {
	path: ['factory', 'units'],
	summary: 'Queue the grouping of the approved skills of a course into named units.',
	usage: '<course-id> [--yes]',
	description: [
		'Queues the job that groups the approved skills of the course into topic units of the lesson',
		'path, in prerequisite order, with a title and a summary in the language of the course. The',
		'worker asks the author model of the course; an answer that breaks the prerequisite order is',
		'sent back once, and a second one falls back to units derived from the order. A course with',
		'fewer than 2 approved skills gets derived units without a model call.',
		'',
		'The job is keyed by the approved skills and their approved prerequisite edges: running it',
		'again for an unchanged course queues nothing new.'
	].join('\n'),
	options: { yes: yesOption },
	positionals: ['course-id'],
	env: ['DATABASE_URL', 'REDIS_URL'],
	async run(ctx, { values, positionals }) {
		const courseId = positionals[0]!;
		if (!uuid.test(courseId)) {
			throw new UsageError(`<course-id> is a course id, not "${printable(courseId)}".`);
		}
		const db = ctx.db();
		const course = await findCourse(db, courseId);
		if (course === undefined) throw new Failure(`There is no course ${courseId}.`);
		await confirmChange(
			ctx,
			[`queue the grouping of course ${courseId} into units (the worker asks the author model)`],
			{ yes: flag(values, 'yes') }
		);
		const system = createJobSystem({
			db,
			redisUrl: ctx.env.REDIS_URL!,
			definitions: jobDefinitions
		});
		try {
			const { outcome } = await system.enqueue(
				factoryUnits.kind,
				await factoryUnitsInput(db, course.id),
				{ entityId: course.id, courseId: course.id, userId: course.ownerId }
			);
			ctx.out(
				outcome === 'queued'
					? `Queued the units of ${course.id}.`
					: `The units of ${course.id} are already ${outcome === 'done' ? 'grouped for these skills' : 'queued'}.`
			);
		} finally {
			await system.close();
		}
		return 0;
	}
};
