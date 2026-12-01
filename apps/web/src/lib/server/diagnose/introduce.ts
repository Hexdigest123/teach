import { error } from '@sveltejs/kit';
import {
	canIntroduce,
	effectiveStatuses,
	expertiseOf,
	isUsablePlan,
	makeGraph,
	nextCursor,
	planIntroduction,
	prerequisitesMet,
	principleChoices,
	readWorkedSteps,
	type ExpertiseLevel,
	type IntroOptions,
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
	listItemUses,
	listSeenItemIds,
	listSessionAttempts,
	listSkillStates,
	listSkills,
	listStudySessions,
	rebuildSkillStates,
	recordExposure,
	setSessionPlan,
	startStudySession,
	type Db,
	type StudySession
} from '@teach/db';
import type {
	DiagnoseCourse,
	IntroducePage,
	IntroSkill,
	IntroExplainBody,
	IntroStepView,
	IntroWorkedStep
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
	/**
	 * Self-explanation: per worked example, the principle the learner chose for each step (by its
	 * index). The first choice is kept. It is no evidence and never becomes an attempt.
	 */
	explained?: Record<string, Record<string, string>>;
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
	/** The policy the course is judged under (`course.policyVersion`). */
	policy: PolicyParams;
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
		examDate: membership.examDate,
		policy: policy.params as PolicyParams
	};
	return context;
}

const skillOf = (context: Context, skillId: string) => {
	const name = context.names.get(skillId);
	if (name === undefined) error(404, 'Not found');
	return { id: skillId, name };
};

/** What the course's policy says about introductions. */
const introOptions = (context: Context): IntroOptions => ({
	advancedExample: context.policy.introduction.advanced_example
});

async function planFor(
	deps: IntroduceDeps,
	user: { id: string },
	context: Context,
	skillId: string
) {
	const uses = await listItemUses(deps.db, context.course.id);
	// Seen: answered in any mode, or read as a worked example.
	const pools = buildPools(uses, await listSeenItemIds(deps.db, user.id, context.course.id));
	const level = expertiseOf(context.graph, context.statuses, skillId, context.folds.get(skillId));
	const pool = pools.introductions.get(skillId);
	const steps = pool ? planIntroduction(level, pool, introOptions(context)) : [];
	return { level, steps };
}

/**
 * The shown steps of a worked example. An example asks for the principle of each step while it
 * has more than one to choose from; a faded or completion step shows the steps that are not
 * hidden, with their principles, and all of them once the answer has its verdict.
 */
export function workedStepsView(
	step: IntroStep,
	workedSteps: unknown,
	explained: Record<string, string>,
	resolved: boolean,
	render: (markdown: string) => IntroWorkedStep['html']
): { steps: IntroWorkedStep[]; hidden: number; principles: string[] | null } {
	const all = readWorkedSteps(workedSteps);
	if (step.kind === 'example') {
		const principles = principleChoices(all);
		return {
			principles,
			hidden: 0,
			steps: all.map((entry, index) => {
				const chosen = principles === null ? null : (explained[String(index)] ?? null);
				return {
					html: render(entry.textMd),
					principle: principles === null || chosen !== null ? entry.principle : null,
					chosen,
					correct: chosen === null ? null : chosen === entry.principle
				};
			})
		};
	}
	const hidden = resolved ? 0 : Math.min(step.hidden ?? 0, all.length);
	const shown = step.hidden === undefined ? [] : all.slice(0, all.length - hidden);
	return {
		principles: null,
		hidden: step.hidden === undefined ? 0 : hidden,
		steps: shown.map((entry) => ({
			html: render(entry.textMd),
			principle: entry.principle,
			chosen: null,
			correct: null
		}))
	};
}

/** Every step of an example with choices has the learner's principle. */
const fullyExplained = (workedSteps: unknown, explained: Record<string, string> | undefined) => {
	const all = readWorkedSteps(workedSteps);
	if (principleChoices(all) === null) return true;
	return all.every((_, index) => explained?.[String(index)] !== undefined);
};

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
	const lang = language(context.course);
	const worked = workedStepsView(
		step,
		item.key.workedSteps,
		plan.explained?.[item.id] ?? {},
		attempt?.status === 'resolved',
		(markdown) => renderMarkdown(markdown, lang)
	);
	const view: IntroStepView = {
		kind: step.kind,
		position: plan.cursor + 1,
		task: taskOf(item, plan.cursor + 1, lang, attempt),
		solutionHtml:
			step.kind === 'example' && worked.steps.length === 0 && item.key.referenceSolutionMd
				? renderMarkdown(item.key.referenceSolutionMd, lang)
				: null,
		workedSteps: worked.steps,
		hiddenSteps: worked.hidden,
		principles: worked.principles,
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
 * Self-explanation: the learner names the principle that justifies one step of the worked
 * example in front of them. The first choice is kept in the plan; it is not evidence and makes
 * no attempt. Answers whether it was the step's principle, and which that is.
 */
export async function explainIntroStep(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	rawBody: unknown
): Promise<{ correct: boolean; principle: string }> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const body = (rawBody ?? {}) as Partial<IntroExplainBody>;
	if (
		typeof body.sessionId !== 'string' ||
		typeof body.principle !== 'string' ||
		!Number.isInteger(body.step)
	)
		error(400, 'Bad request');
	const session = await ownedSession(db, user!, course, body.sessionId);
	if (!isIntro(session) || session.endedAt !== null) error(409, 'The introduction is over');
	const plan = planOf(session);
	const step = plan.steps[plan.cursor];
	if (!step || step.kind !== 'example') error(404, 'Not found');
	const item = await findServerItem(db, step.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	const all = readWorkedSteps(item.key.workedSteps);
	const choices = principleChoices(all);
	const target = all[body.step!];
	if (choices === null || target === undefined) error(404, 'Not found');
	if (!choices.includes(body.principle)) error(422, 'Not one of the principles');
	const mine = plan.explained?.[item.id] ?? {};
	const chosen = mine[String(body.step)] ?? body.principle;
	if (mine[String(body.step)] === undefined) {
		const next: IntroPlan = {
			...plan,
			explained: { ...plan.explained, [item.id]: { ...mine, [String(body.step)]: chosen } }
		};
		await setSessionPlan(db, session.id, next as never);
	}
	return { correct: chosen === target.principle, principle: target.principle };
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
	} else {
		const item = await findServerItem(db, step.itemId);
		if (item && !fullyExplained(item.key.workedSteps, plan.explained?.[item.id]))
			error(409, 'Explain every step first');
		// A read worked example counts as seen when a variant is chosen.
		if (item)
			await recordExposure(db, {
				userId: user!.id,
				courseId: course.id,
				itemId: item.id,
				kind: 'worked_example'
			});
	}
	// A step shown only after a failure is passed over when the task before it was correct.
	const attempts = await listSessionAttempts(db, session.id);
	const correct = (itemId: string) =>
		attempts.some((attempt) => attempt.itemId === itemId && attempt.outcome === 'correct');
	const next: IntroPlan = { ...plan, cursor: nextCursor(plan.steps, plan.cursor, correct) };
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
