import { error } from '@sveltejs/kit';
import {
	canIntroduce,
	effectiveStatuses,
	expertiseOf,
	isUsablePlan,
	makeGraph,
	planIntroduction,
	prerequisitesMet,
	type ExpertiseLevel,
	type IntroStep,
	type PolicyParams,
	type RequiresEdge,
	type SkillFold,
	type SkillGraph
} from '@teach/core';
import {
	endStudySession,
	findServerItem,
	findSessionItemAttempt,
	getPolicy,
	listApprovedRequires,
	listAttemptedItemIds,
	listItemUses,
	listSessionAttempts,
	listSkillStates,
	listSkills,
	listStudySessions,
	rebuildSkillStates,
	setSessionPlan,
	startStudySession,
	type Db,
	type StudySession
} from '@teach/db';
import type {
	DiagnoseCourse,
	IntroducePage,
	IntroSkill,
	IntroStepView
} from '#lib/diagnose/types.ts';
import type { AttemptState } from '#lib/study/types.ts';
import { countSessionInGame } from '../game/count.ts';
import { memberMayDo } from '../courses/access.ts';
import { studiedCourse } from '../study/access.ts';
import { loadAttemptState, parseAnswerBody, taskOf, type StudyDeps } from '../study/service.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import { ownedSession, storeAnswer } from './answer.ts';
import { buildPools } from './pools.ts';

export interface IntroduceDeps extends StudyDeps {
	/** The `requires` edges of the course; the approved ones in the database by default. */
	edges?: (courseId: string) => Promise<RequiresEdge[]>;
}

type User = { id: string; locale?: string } | null;

/** What an introduction session keeps in its plan: the steps are fixed when it starts. */
interface IntroPlan {
	schema_version: 1;
	skillId: string;
	level: ExpertiseLevel;
	steps: IntroStep[];
	/** The step in front of the learner. */
	cursor: number;
	/** The learner introduced the skill although a prerequisite is not met. */
	override: boolean;
}

const language = (course: { locale: string }): ContentLanguage =>
	course.locale === 'de' ? 'de' : 'en';

const planOf = (session: StudySession) => session.plan as unknown as IntroPlan;

const isIntro = (session: StudySession) =>
	session.mode === 'introduce' && typeof planOf(session).skillId === 'string';

interface Context {
	course: DiagnoseCourse;
	graph: SkillGraph;
	edges: RequiresEdge[];
	names: Map<string, string>;
	folds: Map<string, SkillFold>;
	statuses: ReturnType<typeof effectiveStatuses>;
	examDate: string | null;
}

async function loadContext(deps: IntroduceDeps, user: { id: string }, courseId: string) {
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
	const context: Context = {
		course: { id: course.id, title: course.title, locale: course.locale },
		graph,
		edges,
		names: new Map(skills.map((skill) => [skill.id, skill.name])),
		folds,
		statuses: effectiveStatuses(folds, graph, policy.params as PolicyParams),
		examDate: membership.examDate
	};
	return context;
}

const skillOf = (context: Context, skillId: string) => {
	const name = context.names.get(skillId);
	if (name === undefined) error(404, 'Not found');
	return { id: skillId, name };
};

async function planFor(
	deps: IntroduceDeps,
	user: { id: string },
	context: Context,
	skillId: string
) {
	const uses = await listItemUses(deps.db, context.course.id);
	const pools = buildPools(uses, await listAttemptedItemIds(deps.db, user.id, context.course.id));
	const level = expertiseOf(context.graph, context.statuses, skillId, context.folds.get(skillId));
	const pool = pools.introductions.get(skillId);
	const steps = pool ? planIntroduction(level, pool) : [];
	return { level, steps };
}

const isMet = (context: Context, id: string) =>
	['provisional', 'consolidating', 'mastered'].includes(
		context.statuses.get(id)?.status ?? 'unseen'
	);

/** The skills of the course with the prerequisite gate and whether there is material for them. */
async function chooseList(deps: IntroduceDeps, context: Context): Promise<IntroSkill[]> {
	const uses = await listItemUses(deps.db, context.course.id);
	const pools = buildPools(uses, new Set()).introductions;
	return context.graph.skills.map((id) => {
		const pool = pools.get(id);
		const needs = (context.graph.prerequisites.get(id) ?? []).filter(
			(need) => !isMet(context, need)
		);
		return {
			id,
			name: context.names.get(id) ?? id,
			status: context.statuses.get(id)?.status ?? 'unseen',
			ready: prerequisitesMet(context.graph, context.statuses, id),
			needs: needs.map((need) => context.names.get(need) ?? need),
			material: pool !== undefined && isUsablePlan(planIntroduction('advanced', pool))
		};
	});
}

/** The newest open introduction session of a skill. */
async function openSession(db: Db, userId: string, courseId: string, skillId: string) {
	const sessions = await listStudySessions(db, userId, courseId, 20);
	return sessions.find(
		(session) => isIntro(session) && session.endedAt === null && planOf(session).skillId === skillId
	);
}

/** The page of the introduction: the choice of a skill, the step in front of the person, or the end. */
export async function loadIntroducePage(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	skillId: string | null,
	sessionId: string | null
): Promise<IntroducePage> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	if (skillId === null && sessionId === null) {
		return { state: 'choose', course: context.course, skills: await chooseList(deps, context) };
	}
	let session: StudySession | undefined;
	if (sessionId !== null) {
		session = await ownedSession(db, user!, course, sessionId);
		if (!isIntro(session)) error(404, 'Not found');
	} else {
		session = await openSession(db, user!.id, course.id, skillId!);
	}
	const target = skillOf(context, session ? planOf(session).skillId : skillId!);
	if (!session) {
		const { level, steps } = await planFor(deps, user!, context, target.id);
		if (!isUsablePlan(steps)) return { state: 'empty', course: context.course, skill: target };
		const needs = (context.graph.prerequisites.get(target.id) ?? []).filter(
			(need) => !isMet(context, need)
		);
		return {
			state: 'ready',
			course: context.course,
			skill: target,
			level,
			steps: steps.length,
			needs: needs.map((need) => context.names.get(need) ?? need),
			status: context.statuses.get(target.id)?.status ?? 'unseen'
		};
	}
	const plan = planOf(session);
	if (session.endedAt !== null || plan.cursor >= plan.steps.length) {
		return { state: 'done', course: context.course, skill: target, level: plan.level };
	}
	const step = plan.steps[plan.cursor];
	const item = await findServerItem(db, step.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	const existing = await findSessionItemAttempt(db, session.id, item.id);
	let attempt: AttemptState | null = null;
	if (existing) attempt = await loadAttemptState(deps, user, course.id, existing.id);
	const view: IntroStepView = {
		kind: step.kind,
		position: plan.cursor + 1,
		task: taskOf(item, plan.cursor + 1, language(context.course), attempt),
		solutionHtml:
			step.kind === 'example' && item.key.referenceSolutionMd
				? renderMarkdown(item.key.referenceSolutionMd, language(context.course))
				: null,
		attempt
	};
	return {
		state: 'step',
		course: context.course,
		skill: target,
		level: plan.level,
		sessionId: session.id,
		total: plan.steps.length,
		step: view
	};
}

/** Starts the introduction of a skill, or returns to the one that is open. */
export async function startIntroduction(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	skillId: string,
	override: boolean
): Promise<StudySession> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const context = await loadContext(deps, user!, course.id);
	skillOf(context, skillId);
	const open = await openSession(db, user!.id, course.id, skillId);
	if (open) return open;
	const status = context.statuses.get(skillId)?.status ?? 'unseen';
	if (status === 'consolidating' || status === 'mastered') error(409, 'The skill is known');
	// The prerequisite gate counts the skills; the learner may lift it for one skill, which is logged.
	const lifted =
		override && status === 'unseen' && !canIntroduce(context.graph, context.statuses, skillId);
	if (status === 'unseen' && !canIntroduce(context.graph, context.statuses, skillId) && !lifted) {
		error(409, 'A skill it needs is not known yet');
	}
	const { level, steps } = await planFor(deps, user!, context, skillId);
	if (!isUsablePlan(steps)) error(409, 'There is no material for this skill yet');
	const plan: IntroPlan = {
		schema_version: 1,
		skillId,
		level,
		steps,
		cursor: 0,
		override: lifted
	};
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'introduce',
		plan: plan as never
	});
}

/** The answer to an answered step: stored as an attempt of the introduction and checked. */
export async function submitIntroAnswer(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	rawBody: unknown
): Promise<AttemptState> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const body = parseAnswerBody(rawBody);
	const session = await ownedSession(db, user!, course, body.sessionId);
	if (!isIntro(session) || session.endedAt !== null) error(409, 'The introduction is over');
	const plan = planOf(session);
	const step = plan.steps[plan.cursor];
	if (!step || step.itemId !== body.itemId || step.kind === 'example') error(404, 'Not found');
	const item = await findServerItem(db, body.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	const existing = await findSessionItemAttempt(db, session.id, item.id);
	const attempt = await storeAnswer(
		deps,
		user!,
		course,
		session,
		item,
		body,
		'introduce',
		existing
	);
	return loadAttemptState(deps, user, course.id, attempt.id);
}

/**
 * Moves to the next step. A step that is answered must have its answer first. After the last step
 * the introduction is finished, and the stored skill states are brought up to date.
 */
export async function advanceIntroduction(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	sessionId: string
): Promise<{ done: boolean }> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const session = await ownedSession(db, user!, course, sessionId);
	if (!isIntro(session)) error(404, 'Not found');
	if (session.endedAt !== null) return { done: true };
	const plan = planOf(session);
	const step = plan.steps[plan.cursor];
	if (!step) return { done: true };
	if (step.kind !== 'example') {
		const attempt = await findSessionItemAttempt(db, session.id, step.itemId);
		if (!attempt) error(409, 'Answer the task first');
	}
	const next: IntroPlan = { ...plan, cursor: plan.cursor + 1 };
	await setSessionPlan(db, session.id, next as never);
	const done = next.cursor >= next.steps.length;
	if (done) await endStudySession(db, session.id, { finished: true });
	const context = await loadContext(deps, user!, course.id);
	await rebuildSkillStates(db, {
		userId: user!.id,
		courseId: course.id,
		settings: { edges: context.edges, examDate: context.examDate }
	});
	if (done) {
		const own = await listSessionAttempts(db, session.id);
		await countSessionInGame(
			db,
			session.id,
			own.map((attempt) => attempt.id)
		);
	}
	return { done };
}
