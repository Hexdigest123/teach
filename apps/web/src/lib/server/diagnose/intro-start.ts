import { error } from '@sveltejs/kit';
import {
	effectiveStatuses,
	expertiseOf,
	isUsablePlan,
	makeGraph,
	planIntroduction,
	skillNodeKey,
	type ExpertiseLevel,
	type IntroOptions,
	type IntroStep,
	type PolicyParams,
	type RequiresEdge,
	type SkillFold,
	type SkillGraph
} from '@teach/core';
import {
	getPolicy,
	listApprovedRequires,
	listItemUses,
	listSeenItemIds,
	listSkillStates,
	listSkills,
	listStudySessions,
	startStudySession,
	type Db,
	type StudySession
} from '@teach/db';
import type { DiagnoseCourse } from '#lib/diagnose/types.ts';
import { memberMayDo } from '../courses/access.ts';
import { loadPath, nodeByKey } from '../path/load.ts';
import { studiedCourse } from '../study/access.ts';
import { parsePlan, type LessonPlan } from '../study/plan.ts';
import type { StudyDeps } from '../study/service.ts';
import { buildPools } from './pools.ts';

/*
 * Starting an introduction: what it is planned from, its plan, and its session. Kept apart from
 * the screen of the introduction (`introduce.ts`) so that the lesson path can start one.
 */

export interface IntroduceDeps extends StudyDeps {
	/** The `requires` edges of the course; the approved ones in the database by default. */
	edges?: (courseId: string) => Promise<RequiresEdge[]>;
}

export type User = { id: string; locale?: string } | null;

/** What an introduction session keeps in its plan: the steps are fixed when it starts. */
export interface IntroPlan {
	schema_version: 1;
	skillId: string;
	level: ExpertiseLevel;
	steps: IntroStep[];
	/** The step in front of the learner. */
	cursor: number;
	/** The learner introduced the skill although a prerequisite is not met. */
	override: boolean;
	/**
	 * Self-explanation: per worked example, the principle the learner chose for each step (by its
	 * index). The first choice is kept. It is no evidence and never becomes an attempt.
	 */
	explained?: Record<string, Record<string, string>>;
	/** The introduction is the intro node of the lesson path; read with `parsePlan`. */
	lesson?: LessonPlan;
}

export const planOf = (session: StudySession) => session.plan as unknown as IntroPlan;

export const isIntro = (session: StudySession) =>
	session.mode === 'introduce' && typeof planOf(session).skillId === 'string';

export interface Context {
	course: DiagnoseCourse;
	graph: SkillGraph;
	edges: RequiresEdge[];
	names: Map<string, string>;
	folds: Map<string, SkillFold>;
	statuses: ReturnType<typeof effectiveStatuses>;
	examDate: string | null;
	/** The policy the course is judged under (`course.policyVersion`). */
	policy: PolicyParams;
}

export async function loadContext(
	deps: IntroduceDeps,
	user: { id: string },
	courseId: string
): Promise<Context> {
	const { db } = deps;
	const { membership } = await memberMayDo(db, user, courseId, 'study');
	const course = membership.course;
	const skills = await listSkills(db, course.id, { status: 'approved' });
	const edges = await (deps.edges ?? ((id: string) => listApprovedRequires(db, id)))(course.id);
	const graph = makeGraph(
		skills.map((skill) => skill.id),
		edges
	);
	const rows = await listSkillStates(db, user.id, course.id);
	const folds = new Map(rows.map((row) => [row.skillId, row.counters]));
	const policy = await getPolicy(db, course.policyVersion);
	if (!policy) error(500, 'The policy of the course is missing');
	return {
		course: { id: course.id, title: course.title, locale: course.locale },
		graph,
		edges,
		names: new Map(skills.map((skill) => [skill.id, skill.name])),
		folds,
		statuses: effectiveStatuses(folds, graph, policy.params as PolicyParams),
		examDate: membership.examDate,
		policy: policy.params as PolicyParams
	};
}

export const skillOf = (context: Context, skillId: string) => {
	const name = context.names.get(skillId);
	if (name === undefined) error(404, 'Not found');
	return { id: skillId, name };
};

/** What the course's policy says about introductions. */
const introOptions = (context: Context): IntroOptions => ({
	advancedExample: context.policy.introduction.advanced_example
});

/** The steps of the introduction of a skill, at the learner's level unless `level` is given. */
export async function planFor(
	deps: IntroduceDeps,
	user: { id: string },
	context: Context,
	skillId: string,
	level?: ExpertiseLevel
) {
	const uses = await listItemUses(deps.db, context.course.id);
	// Seen: answered in any mode, or read as a worked example.
	const pools = buildPools(uses, await listSeenItemIds(deps.db, user.id, context.course.id));
	const planned =
		level ?? expertiseOf(context.graph, context.statuses, skillId, context.folds.get(skillId));
	const pool = pools.introductions.get(skillId);
	const steps = pool ? planIntroduction(planned, pool, introOptions(context)) : [];
	return { level: planned, steps };
}

/**
 * The newest open introduction session of a skill. With `lesson`, only one started as that
 * lesson of the path (the same node, as a replay or not); without, any.
 */
export async function openSession(
	db: Db,
	userId: string,
	courseId: string,
	skillId: string,
	lesson?: LessonPlan
) {
	const sessions = await listStudySessions(db, userId, courseId, 20);
	return sessions.find((session) => {
		if (!isIntro(session) || session.endedAt !== null || planOf(session).skillId !== skillId) {
			return false;
		}
		if (lesson === undefined) return true;
		const own = parsePlan(session.plan).lesson;
		return own?.nodeKey === lesson.nodeKey && own.replay === lesson.replay;
	});
}

/**
 * A new introduction session of a skill with the steps planned now, or null when the plan has no
 * step the learner answers (`isUsablePlan`): then there is nothing to introduce it with.
 */
export async function createIntroduction(
	deps: IntroduceDeps,
	user: { id: string },
	context: Context,
	skillId: string,
	options: { override: boolean; lesson?: LessonPlan; level?: ExpertiseLevel }
): Promise<StudySession | null> {
	const { level, steps } = await planFor(deps, user, context, skillId, options.level);
	if (!isUsablePlan(steps)) return null;
	const plan: IntroPlan = {
		schema_version: 1,
		skillId,
		level,
		steps,
		cursor: 0,
		override: options.override,
		...(options.lesson ? { lesson: options.lesson } : {})
	};
	return startStudySession(deps.db, {
		userId: user.id,
		courseId: context.course.id,
		mode: 'introduce',
		plan: plan as never
	});
}

/**
 * The lesson an introduction of the skill starts as on the learner's lesson path: its intro node
 * when that is current, or done (then a replay, which records nothing). Null when the path holds
 * it locked or in preparation, or has no such skill: the path decides which skill comes next.
 */
export async function introLessonOf(
	db: Db,
	userId: string,
	courseId: string,
	skillId: string
): Promise<LessonPlan | null> {
	const node = nodeByKey(await loadPath(db, userId, courseId), skillNodeKey(skillId, 'intro'));
	if (node?.state !== 'current' && node?.state !== 'done') return null;
	return { nodeKey: node.key, kind: 'intro', round: 1, replay: node.state === 'done' };
}

/**
 * Starts the introduction of a skill as the intro node of the lesson path, or returns to the one
 * of that node that is open. The path has decided that the skill comes now, so neither the
 * prerequisite gate nor a skill that is known already holds it back. Null when its plan has no
 * step the learner answers: the node then serves a round of tasks instead. `level` plans for that
 * level instead of the learner's.
 */
export async function startPathIntroduction(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	skillId: string,
	lesson: LessonPlan,
	level?: ExpertiseLevel
): Promise<StudySession | null> {
	const course = await studiedCourse(deps.db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	skillOf(context, skillId);
	const open = await openSession(deps.db, user!.id, course.id, skillId, lesson);
	if (open) return open;
	return createIntroduction(deps, user!, context, skillId, { override: false, lesson, level });
}
