import {
	derivedUnitId,
	deriveUnits,
	pathOrder,
	validateUnits,
	type RequiresEdge,
	type UnitSource
} from '@teach/core';
import {
	findCourse,
	listRequiresEdges,
	listSkills,
	listUnits,
	replaceUnits,
	type Db,
	type DerivedUnitRef,
	type NewUnit,
	type Skill
} from '@teach/db';
import { ask } from '@teach/factory';
import type { ModelGateway } from '@teach/ingest';
import type { InputOf, factoryUnits } from '@teach/jobs';
import type { CallContext } from '@teach/llm';
import { courseUnits, courseUnitsMessage } from '@teach/prompts';
import type { JobHandler } from '../handler';
import { translate } from './factory';

/** What the units handler needs from the outside. The tests bring their own gateway. */
export interface UnitsRuntime {
	/** The background gateway for a database. Made once per database. */
	forDb: (db: Db) => { gateway: ModelGateway };
}

export interface GroupedUnits {
	source: UnitSource;
	units: NewUnit[];
	/** How often the model was asked: 0 for a course too small to group, else 1 or 2. */
	calls: number;
	/** What was wrong with the last answer, when it fell back to the derived units. */
	errors: string[];
}

type CourseUnitsAnswer = { units: { title: string; summary: string | null; skills: string[] }[] };

/** The units `deriveUnits` makes, each titled after its first skill. */
function derivedUnits(skills: readonly Skill[], requires: readonly RequiresEdge[]): NewUnit[] {
	const names = new Map(skills.map((skill) => [skill.id, skill.name]));
	return deriveUnits(skills, requires).map((unit) => ({
		title: names.get(unit.titleSkillId)!,
		summary: null,
		skillIds: unit.skillIds
	}));
}

/**
 * What is wrong with an answer of the model, in its own terms (slugs), empty when nothing is: the
 * rules of `validateUnits`, and a title that is blank.
 */
function answerErrors(
	answer: CourseUnitsAnswer,
	slugs: readonly string[],
	requires: readonly RequiresEdge[]
): string[] {
	const errors = validateUnits(
		answer.units.map((unit) => ({ skillIds: unit.skills })),
		slugs.map((slug) => ({ id: slug })),
		requires
	).map((error) => error.message);
	if (answer.units.length === 0) errors.push('there are no units');
	answer.units.forEach((unit, index) => {
		if (unit.title.trim() === '') errors.push(`unit ${index + 1} has no title`);
	});
	return errors;
}

/**
 * Groups the approved skills of a course into named units with the `course.units` prompt. An
 * answer that breaks the rules is sent back once with what was wrong; a second one that breaks
 * them gives way to `deriveUnits`. A course with fewer than 2 approved skills is derived without
 * asking. A model that cannot be asked throws its `ModelFailure`.
 */
export async function groupCourseUnits(args: {
	/** Called only when there is something to ask. */
	gateway: () => ModelGateway;
	locale: 'de' | 'en';
	skills: readonly Skill[];
	/** The approved `requires` edges; edges to skills that are not in `skills` are ignored. */
	requires: readonly RequiresEdge[];
	context: CallContext;
}): Promise<GroupedUnits> {
	const known = new Set(args.skills.map((skill) => skill.id));
	const requires = args.requires.filter((edge) => known.has(edge.from) && known.has(edge.to));
	const derived = (errors: string[], calls: number): GroupedUnits => ({
		source: 'derived',
		units: derivedUnits(args.skills, requires),
		calls,
		errors
	});
	if (args.skills.length < 2) return derived([], 0);

	const byId = new Map(args.skills.map((skill) => [skill.id, skill]));
	const ordered = pathOrder(args.skills, requires).map((skill) => byId.get(skill.id)!);
	const gateway = args.gateway();
	const slugOf = new Map(args.skills.map((skill) => [skill.id, skill.slug]));
	const idOf = new Map(args.skills.map((skill) => [skill.slug, skill.id]));
	const bySlug = requires.map((edge) => ({
		from: slugOf.get(edge.from)!,
		to: slugOf.get(edge.to)!
	}));
	const input = {
		locale: args.locale,
		skills: ordered.map((skill) => ({
			slug: skill.slug,
			name: skill.name,
			kind: skill.kind,
			examWeight: skill.examWeight,
			description: skill.descriptionMd
		})),
		requires: bySlug
	};

	let errors: string[] = [];
	for (let calls = 1; calls <= 2; calls++) {
		const answered = await ask(gateway, {
			prompt: courseUnits,
			role: 'author',
			context: args.context,
			messages: [{ role: 'user', content: courseUnitsMessage({ ...input, errors }) }]
		});
		const answer = answered.value;
		errors = answerErrors(
			answer,
			ordered.map((skill) => skill.slug),
			bySlug
		);
		if (errors.length === 0) {
			return {
				source: 'model',
				units: answer.units.map((unit) => ({
					title: unit.title.trim(),
					summary: unit.summary?.trim() || null,
					skillIds: unit.skills.map((slug) => idOf.get(slug)!)
				})),
				calls,
				errors
			};
		}
	}
	return derived(errors, 2);
}

/**
 * The units the lesson path shows while a course has none stored: those `deriveUnits` makes of
 * the approved skills, with the ids `loadPath` gives them. `replaceUnits` moves the passes of their
 * chests and reviews to the units that take their place.
 */
export function shownDerivedUnits(
	skills: readonly Pick<Skill, 'id' | 'slug'>[],
	requires: readonly RequiresEdge[]
): DerivedUnitRef[] {
	return deriveUnits(
		skills.map(({ id, slug }) => ({ id, slug })),
		requires
	).map((unit) => ({ id: derivedUnitId(unit.titleSkillId), skillIds: unit.skillIds }));
}

/**
 * `factory.units`: groups the approved skills of the course as they stand now (the hash in the
 * input only keys the job) and replaces its units when the job commits, keeping the progress of
 * the learners on the units the path showed before. A course that is gone ends the job without a
 * model call.
 */
export function createUnitsHandler(
	runtime: UnitsRuntime
): JobHandler<InputOf<typeof factoryUnits>> {
	return async (context) => {
		const course = await findCourse(context.db, context.input.courseId);
		if (course === undefined) {
			await context.commit();
			return;
		}
		const [skills, requires] = await Promise.all([
			listSkills(context.db, course.id, { status: 'approved' }),
			listRequiresEdges(context.db, course.id)
		]);
		let grouped: GroupedUnits;
		try {
			grouped = await groupCourseUnits({
				gateway: () => runtime.forDb(context.db).gateway,
				locale: course.locale,
				skills,
				requires,
				context: {
					userId: context.run.userId,
					courseId: course.id,
					jobRunId: context.run.id,
					entityKind: 'course',
					entityId: course.id
				}
			});
		} catch (error) {
			throw translate(error);
		}
		await context.commit(async (tx) => {
			const stored = await listUnits(tx, course.id);
			const shown = stored.length === 0 ? shownDerivedUnits(skills, requires) : [];
			await replaceUnits(tx, course.id, grouped.units, grouped.source, shown);
		});
	};
}
