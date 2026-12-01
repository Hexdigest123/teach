import { error, redirect } from '@sveltejs/kit';
import {
	canIntroduce,
	skillNodeKey,
	isUsablePlan,
	nextCursor,
	planIntroduction,
	prerequisitesMet,
	principleChoices,
	readWorkedSteps,
	type IntroStep
} from '@teach/core';
import {
	endStudySession,
	findServerItem,
	findSessionItemAttempt,
	listItemUses,
	listSessionAttempts,
	rebuildSkillStates,
	recordExposure,
	recordPathPasses,
	moveSessionCursor,
	recordExplanation,
	type StudySession
} from '@teach/db';
import type {
	IntroducePage,
	IntroSkill,
	IntroExplainBody,
	IntroStepView,
	IntroWorkedStep
} from '#lib/diagnose/types.ts';
import type { AttemptState } from '#lib/study/types.ts';
import { countSessionInGame } from '../game/count.ts';
import { loadPath, nodeByKey } from '../path/load.ts';
import { studiedCourse } from '../study/access.ts';
import { summaryPath } from '../study/advance.ts';
import { parsePlan } from '../study/plan.ts';
import { loadAttemptState, parseAnswerBody, taskOf } from '../study/service.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import { ownedSession, storeAnswer } from './answer.ts';
import {
	createIntroduction,
	introLessonOf,
	isIntro,
	loadContext,
	openSession,
	planFor,
	planOf,
	skillOf,
	startPathIntroduction,
	type Context,
	type IntroduceDeps,
	type User
} from './intro-start.ts';
import { buildPools } from './pools.ts';

export type { IntroduceDeps };

const language = (course: { locale: string }): ContentLanguage =>
	course.locale === 'de' ? 'de' : 'en';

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

/**
 * The skills of the course with the prerequisite gate, whether there is material for them, and
 * whether the learner's lesson path lets their introduction start now.
 */
async function chooseList(
	deps: IntroduceDeps,
	user: { id: string },
	context: Context
): Promise<IntroSkill[]> {
	const [uses, path] = await Promise.all([
		listItemUses(deps.db, context.course.id),
		loadPath(deps.db, user.id, context.course.id)
	]);
	const pools = buildPools(uses, new Set()).introductions;
	return context.graph.skills.map((id) => {
		const pool = pools.get(id);
		const needs = (context.graph.prerequisites.get(id) ?? []).filter(
			(need) => !isMet(context, need)
		);
		const state = nodeByKey(path, skillNodeKey(id, 'intro'))?.state;
		return {
			id,
			name: context.names.get(id) ?? id,
			status: context.statuses.get(id)?.status ?? 'unseen',
			ready: prerequisitesMet(context.graph, context.statuses, id),
			needs: needs.map((need) => context.names.get(need) ?? need),
			material: pool !== undefined && isUsablePlan(planIntroduction('advanced', pool)),
			open: state === 'current' || state === 'done'
		};
	});
}

/**
 * The page of the introduction: the choice of a skill, the step in front of the person, or the
 * end. A skill (`skillId`) is introduced only as its intro node of the learner's lesson path,
 * when that is current or done (403 otherwise); an open session (`sessionId`) is its owner's to
 * resume. An introduction of the path that is finished goes on to its summary.
 */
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
		return {
			state: 'choose',
			course: context.course,
			skills: await chooseList(deps, user!, context)
		};
	}
	let session: StudySession | undefined;
	if (sessionId !== null) {
		session = await ownedSession(db, user!, course, sessionId);
		if (!isIntro(session)) error(404, 'Not found');
	} else {
		const lesson = await introLessonOf(db, user!.id, course.id, skillId!);
		if (lesson === null) error(403, 'Finish the lessons before this one first');
		session = await openSession(db, user!.id, course.id, skillId!, lesson);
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
	if (session.finishedAt !== null && parsePlan(session.plan).lesson !== null) {
		redirect(303, summaryPath(course.id, session.id));
	}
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

/**
 * Starts the introduction of a skill, or returns to the one that is open. The prerequisite gate
 * holds back a skill whose prerequisites are not known; `override` lifts it for this skill,
 * which is logged. The routes start introductions only from the lesson path
 * (`startLessonIntroduction`); this is the introduction on its own, as the simulated learners of
 * a seed take it.
 */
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
	const session = await createIntroduction(deps, user!, context, skillId, { override: lifted });
	if (session === null) error(409, 'There is no material for this skill yet');
	return session;
}

/**
 * Starts the introduction of a skill from the introduction page (`?skill=`): as the intro node
 * of the learner's lesson path, which must be current or done (403); any wish to lift the
 * prerequisite gate is moot, the path decides. 409 when the skill has no material for it.
 */
export async function startLessonIntroduction(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	skillId: string
): Promise<StudySession> {
	const course = await studiedCourse(deps.db, user, courseId);
	const lesson = await introLessonOf(deps.db, user!.id, course.id, skillId);
	if (lesson === null) error(403, 'Finish the lessons before this one first');
	const session = await startPathIntroduction(deps, user, course.id, skillId, lesson);
	if (session === null) error(409, 'There is no material for this skill yet');
	return session;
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
	// One atomic update of the plan: answers on two steps at once must both stay.
	const chosen =
		(await recordExplanation(db, session.id, item.id, body.step!, body.principle)) ??
		body.principle;
	return { correct: chosen === target.principle, principle: target.principle };
}

/**
 * Records the pass of the intro node an introduction of the lesson path was started as, unless
 * it was a replay. Asking again records nothing new.
 */
async function recordIntroPass(session: StudySession, deps: IntroduceDeps) {
	const lesson = parsePlan(session.plan).lesson;
	if (lesson === null || lesson.replay) return;
	await recordPathPasses(deps.db, session.userId, session.courseId, [
		{ nodeKey: lesson.nodeKey, kind: 'lesson', sessionId: session.id }
	]);
}

/**
 * Moves to the next step. A step that is answered must have its answer first. After the last step
 * the introduction is finished, and the stored skill states are brought up to date. An
 * introduction of the lesson path then passes its intro node (not a replay), and `next` is its
 * summary, which leads back to the path; any other introduction has no `next`.
 */
export async function advanceIntroduction(
	deps: IntroduceDeps,
	user: User,
	courseId: string,
	sessionId: string
): Promise<{ done: boolean; next: string | null }> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const session = await ownedSession(db, user!, course, sessionId);
	if (!isIntro(session)) error(404, 'Not found');
	const lesson = parsePlan(session.plan).lesson;
	const next = lesson === null ? null : summaryPath(course.id, session.id);
	if (session.endedAt !== null) {
		// Finished before (a second click, or a second tab): the pass is there, or is made now.
		if (session.finishedAt === null) return { done: true, next: null };
		await recordIntroPass(session, deps);
		return { done: true, next };
	}
	const plan = planOf(session);
	const step = plan.steps[plan.cursor];
	if (!step) return { done: true, next: null };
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
	// Only the cursor is written, so that no other key of the plan is overwritten from this read.
	const cursor = nextCursor(plan.steps, plan.cursor, correct);
	await moveSessionCursor(db, session.id, plan.cursor, cursor);
	const done = cursor >= plan.steps.length;
	if (done) {
		await endStudySession(db, session.id, { finished: true });
		await recordIntroPass(session, deps);
	}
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
	return { done, next: done ? next : null };
}
