import { error } from '@sveltejs/kit';
import { toClientItem, type AnswerType, type Modality, type ServerItem } from '@teach/core';
import {
	applyAttemptXp,
	attemptXp,
	createAttempt,
	getGameSetting,
	sessionXp,
	findAttempt,
	findOpenSession,
	findServerItem,
	findSessionItemAttempt,
	findStudySession,
	findCourse,
	findMisconceptionLabel,
	findExplanationInput,
	explanationJobState,
	listSkillStates,
	LearningError,
	listFeedback,
	listServerItems,
	listSessionAttempts,
	listSkills,
	listVerdicts,
	listActiveItemsWithSkill,
	listActiveItemsWithPurpose,
	listActiveProofItems,
	loadStudySettings,
	startStudySession,
	type Attempt,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import type { Gateway } from '@teach/llm';
import { z } from 'zod';
import type { CheckDeps } from '@teach/verify';
import { checkAttempt, type StoredAnswer } from '@teach/verify/attempt';
import { AnswerShapeError, validateAnswer } from '@teach/verify';
import type { SafeHtml } from '#lib/safe-html.ts';
import type {
	AnswerBody,
	CitationView,
	DisplayView,
	AttemptState,
	CurrentTask,
	GapPart,
	HintState,
	StartSkill,
	StudyMode,
	StepFeedback,
	StepStatus,
	StudyPage,
	SubmitResult,
	VerdictView
} from '#lib/study/types.ts';
import { stepStatuses } from '#lib/study/types.ts';
import { renderMarkdown, type ContentLanguage } from '../markdown.ts';
import { contentLanguage, ownedSession, studiedCourse } from './access.ts';
export { contentLanguage, ownedSession };
import { advanceFrom } from './advance.ts';
import { displayOf, toCheckerAnswer, type DisplayLine } from './answer.ts';
import { isCheckItem } from './check-pool.ts';
import { examIsNear } from './compose.ts';
import { hintStateOf } from './hints.ts';
import { testOutFailed, testOutMistakes } from './lesson-rules.ts';
import { modeLoader, registerModeLoader, type ModeContext } from './modes.ts';
import { hintRungIn, parsePlan } from './plan.ts';
import { extendPracticePlan } from './practice.ts';
import { nextOf } from './next.ts';
import { coursePolicy, extendRelearningPlan, relearnsAfter } from './relearning.ts';
import { revealsSolution } from '#lib/study/hints.ts';

export interface StudyDeps {
	db: Db;
	check: CheckDeps;
	/** Queues the check of an attempt that the request could not decide. */
	enqueueCheck(target: { attemptId: string; userId: string; courseId: string }): Promise<void>;
	/** Asks for the explanation of an attempt that has a verdict: the job `explain.attempt` of the learner. */
	enqueueExplanation(target: {
		attemptId: string;
		userId: string;
		courseId: string;
		locale: 'de' | 'en';
	}): Promise<void>;
	/** The model gateway, for the tutor of practice mode. A deployment without one has no tutor. */
	gateway?: () => Gateway;
}

type User = { id: string; locale?: string } | null;

export const modalityOf: Record<AnswerType, Modality> = {
	math: 'math',
	matrix: 'math',
	set: 'math',
	steps: 'math',
	choice: 'choice',
	ordering: 'choice',
	gaps: 'choice',
	code: 'code',
	proof: 'text'
};

/** The order of the tasks of a session: the ids of its items. */
export function planOf(session: Pick<StudySession, 'plan'>): string[] {
	const ids = (session.plan as { itemIds?: unknown }).itemIds;
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/** Starts a check session over the active items of the course, in the order they were written. */
export async function startCheckSession(
	deps: StudyDeps,
	user: User,
	courseId: string
): Promise<StudySession> {
	const course = await studiedCourse(deps.db, user, courseId);
	// Only items that may serve as a check; a proof is answered on its own screen and judged by a
	// rubric, not by the checker (the pool has none).
	const pool = new Set(
		(await listActiveItemsWithPurpose(deps.db, course.id))
			.filter(isCheckItem)
			.map((row) => row.itemId)
	);
	const items = (await listServerItems(deps.db, course.id, { status: 'active' })).filter((item) =>
		pool.has(item.id)
	);
	if (items.length === 0) error(409, 'The course has no tasks yet');
	return startStudySession(deps.db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'check',
		plan: { schema_version: 1, itemIds: items.map((item) => item.id) }
	});
}

/** `[[id]]` in the text of a gaps item marks a gap; the layout says whether it is chosen or typed. */
export function gapPartsOf(
	promptMd: string,
	gaps: { id: string; options?: { id: string; textMd: string }[] }[]
): GapPart[] {
	const byId = new Map(gaps.map((gap) => [gap.id, gap]));
	const parts: GapPart[] = [];
	const marker = /\[\[([A-Za-z0-9_-]{1,40})\]\]/g;
	let last = 0;
	for (const match of promptMd.matchAll(marker)) {
		const gap = byId.get(match[1]);
		if (!gap) continue;
		if (match.index > last) parts.push({ kind: 'text', text: promptMd.slice(last, match.index) });
		parts.push({
			kind: 'gap',
			id: gap.id,
			options: gap.options?.map((option) => option.textMd)
		});
		last = match.index + match[0].length;
	}
	if (last < promptMd.length) parts.push({ kind: 'text', text: promptMd.slice(last) });
	return parts;
}

function richTextOf(
	layout: ReturnType<typeof toClientItem>['layout'],
	language: ContentLanguage
): Record<string, SafeHtml> {
	const entries =
		layout.kind === 'choice' ? layout.options : layout.kind === 'ordering' ? layout.pieces : [];
	return Object.fromEntries(
		entries.map((entry) => [entry.id, renderMarkdown(entry.textMd, language)])
	);
}

export function taskOf(
	item: ServerItem,
	position: number,
	language: ContentLanguage,
	attempt: AttemptState | null,
	hints: HintState | null = null
): CurrentTask {
	const client = toClientItem(item);
	const layout = client.layout;
	return {
		item: client,
		promptHtml: layout.kind === 'gaps' ? null : renderMarkdown(client.promptMd, language),
		gapParts: layout.kind === 'gaps' ? gapPartsOf(client.promptMd, layout.gaps) : null,
		richText: richTextOf(layout, language),
		position,
		attempt,
		hints
	};
}

/** The step feedback of a Lean verdict (`detail.steps`); anything that is not a step of the known shape is left out. */
export function stepsOf(detail: unknown): StepFeedback[] | null {
	const steps = (detail as { steps?: unknown } | null)?.steps;
	if (!Array.isArray(steps) || steps.length === 0) return null;
	const found: StepFeedback[] = [];
	for (const step of steps) {
		const { index, quote, status } = (step ?? {}) as Record<string, unknown>;
		if (
			typeof index === 'number' &&
			Number.isInteger(index) &&
			typeof quote === 'string' &&
			(stepStatuses as readonly unknown[]).includes(status)
		) {
			found.push({ index, quote: quote.slice(0, 500), status: status as StepStatus });
		}
	}
	return found.length > 0 ? found : null;
}

const reasonFrom = (detail: unknown): string | null => {
	const reason = (detail as { reason?: unknown } | null)?.reason;
	return typeof reason === 'string' ? reason : null;
};

/** The lines the person entered, with their formulas rendered; the formulas are the person's own text, set by KaTeX. */
function displayViewOf(display: unknown): DisplayView[] | null {
	if (!Array.isArray(display)) return null;
	return (display as DisplayLine[]).map((line) =>
		line.kind === 'math'
			? {
					kind: 'math' as const,
					html: renderMarkdown(`$$${line.latex.replaceAll('$', '')}$$`, 'en'),
					...(line.note ? { note: line.note } : {})
				}
			: line
	);
}

/** A verdict source that is a checker, not a model or the person. */
const checkerSources = new Set(['cas', 'key', 'tests', 'lean']);

/** Who found the first wrong line: a line from a model's verdict is labelled as found by AI. */
export const firstErrorStepBy = (source: string | undefined): 'checker' | 'ai' =>
	source === undefined || checkerSources.has(source) ? 'checker' : 'ai';

/** The label of a misconception a hand-written item lists in `params.misconceptions`. */
export function itemMisconceptionLabel(params: unknown, id: string): string | null {
	const listed = (params as { misconceptions?: unknown } | null)?.misconceptions;
	if (!Array.isArray(listed)) return null;
	const found = (listed as unknown[]).find(
		(entry) => (entry as { id?: unknown } | null)?.id === id
	) as { label?: unknown } | undefined;
	return typeof found?.label === 'string' ? found.label : null;
}

/**
 * What a browser may know about the verdict of an attempt. Only for an attempt with an outcome:
 * the reference solution is key material until then.
 */
export async function verdictViewOf(
	db: Db,
	attempt: Attempt,
	item: ServerItem,
	language: ContentLanguage
): Promise<VerdictView> {
	const verdicts = await listVerdicts(db, attempt.id);
	// The verdict that decided: the source of the outcome, else the last one.
	const deciding =
		verdicts.findLast((verdict) => verdict.source === attempt.outcomeSource) ??
		verdicts[verdicts.length - 1];
	const detail = (deciding?.detail ?? null) as {
		reason?: unknown;
		details?: { cases?: unknown };
	} | null;
	const stored = attempt.answer as unknown as StoredAnswer;
	const cases = detail?.details?.cases;
	const feedback = (await listFeedback(db, attempt.id))[0];
	let explanation: VerdictView['explanation'] = null;
	if (feedback) {
		explanation = {
			state: 'ready',
			html: renderMarkdown(feedback.bodyMd, language),
			citations: citationsOf(feedback.citations),
			misconception:
				feedback.misconceptionId === null
					? null
					: ((await findMisconceptionLabel(db, feedback.misconceptionId)) ??
						itemMisconceptionLabel(
							(await findExplanationInput(db, attempt.id))?.item.params,
							feedback.misconceptionId
						))
		};
	} else if ((await explanationJobState(db, attempt.id)) === 'active')
		explanation = { state: 'pending' };
	const source = attempt.outcomeSource ?? deciding?.source ?? null;
	return {
		attemptId: attempt.id,
		outcome: attempt.outcome === 'pending' ? 'inconclusive' : attempt.outcome,
		source: source === 'cas' || source === 'key' || source === 'tests' ? source : null,
		reason: reasonFrom(detail),
		firstErrorStep: deciding?.firstErrorStep ?? null,
		firstErrorStepBy: firstErrorStepBy(deciding?.source),
		skipped: stored.skipped === true,
		cases:
			Array.isArray(cases) && cases.every((value) => typeof value === 'boolean') ? cases : null,
		confidence: attempt.confidence,
		steps: stepsOf(detail),
		display: displayViewOf(stored.display),
		referenceHtml: item.key.referenceSolutionMd
			? renderMarkdown(item.key.referenceSolutionMd, language)
			: null,
		xp: 0,
		explanation
	};
}

/**
 * Counts the attempt in the game layer, once, and says what it earned. The summary counts it
 * again and changes nothing. The game layer is read-only toward the rest of the system: if it
 * fails, the verdict stands and earns nothing yet.
 */
async function xpOf(db: Db, attemptId: string): Promise<number> {
	try {
		await applyAttemptXp(db, attemptId);
		return await attemptXp(db, attemptId);
	} catch {
		return 0;
	}
}

/** The citations of a stored explanation: passage ids and sentences, nothing else is trusted. */
export function citationsOf(stored: unknown): CitationView[] {
	const items = (stored as { items?: unknown } | null)?.items;
	if (!Array.isArray(items)) return [];
	return items.flatMap((entry) => {
		const { passage_id: id, sentence } = (entry ?? {}) as {
			passage_id?: unknown;
			sentence?: unknown;
		};
		return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id)
			? [{ passageId: id, sentence: typeof sentence === 'string' ? sentence : null }]
			: [];
	});
}

/**
 * What the feedback says happens next after a check: read from the state the verdict wrote
 * (`settleAttempt` updates the skill in the same transaction) and from whether relearning
 * follows in this session's day.
 */
async function nextAfterCheck(db: Db, attempt: Attempt, item: ServerItem) {
	const skillId = item.skillIds[0];
	if (skillId === undefined) return null;
	const session = attempt.studySessionId
		? await findStudySession(db, attempt.studySessionId)
		: undefined;
	let relearning = false;
	if (session && relearnsAfter(session)) {
		const course = await findCourse(db, attempt.courseId);
		relearning = course ? (await coursePolicy(db, course)).relearning.max_tasks > 0 : false;
	}
	const state = (await listSkillStates(db, attempt.userId, attempt.courseId)).find(
		(entry) => entry.skillId === skillId
	);
	return nextOf({
		outcome: attempt.outcome,
		relearning,
		dueAt: state?.dueAt ? state.dueAt.getTime() : null,
		now: Date.now()
	});
}

/** A verdict that says something about the answer can be explained; a skip and an undecided one cannot. */
const explainable = (view: VerdictView): boolean =>
	!view.skipped &&
	(view.outcome === 'correct' || view.outcome === 'incorrect' || view.outcome === 'partial');

/**
 * Where an attempt stands. With a verdict in place, the explanation is asked for once (the job is
 * the learner's own, so that their channel hears when it is done); asking again changes nothing.
 * A queue that cannot be reached never takes the verdict away: the panel then has no explanation.
 */
async function stateOf(
	deps: StudyDeps,
	user: { id: string; locale?: string },
	attempt: Attempt,
	item: ServerItem,
	language: ContentLanguage
): Promise<AttemptState> {
	if (attempt.outcome === 'pending') {
		const next = attempt.mode === 'check' ? await nextAfterCheck(deps.db, attempt, item) : null;
		return { status: 'pending', attemptId: attempt.id, ...(next ? { next } : {}) };
	}
	const verdict = await verdictViewOf(deps.db, attempt, item, language);
	verdict.xp = await xpOf(deps.db, attempt.id);
	if (attempt.mode === 'check') verdict.next = await nextAfterCheck(deps.db, attempt, item);
	if (verdict.explanation === null && explainable(verdict)) {
		if ((await explanationJobState(deps.db, attempt.id)) === 'none') {
			try {
				await deps.enqueueExplanation({
					attemptId: attempt.id,
					userId: user.id,
					courseId: attempt.courseId,
					locale: user.locale === 'en' ? 'en' : 'de'
				});
				verdict.explanation = { state: 'pending' };
			} catch {
				// No explanation then; the verdict stands.
			}
		}
	}
	return { status: 'resolved', verdict };
}

/**
 * Where a link points: the skill pages of the course link to `?skill=<id>&mode=practice` and
 * `?skill=<id>&mode=introduce`. A link is only read, never acted on: opening it starts nothing.
 * It is a skill of this course or it is nothing.
 */
export interface StudyIntent {
	skill: string | null;
	mode: string | null;
}

function intentOf(
	intent: StudyIntent | undefined,
	skills: readonly StartSkill[]
): Extract<StudyPage, { state: 'start' }>['intent'] {
	if (!intent || (intent.mode !== 'practice' && intent.mode !== 'introduce')) return null;
	const skill = skills.find((entry) => entry.id === intent.skill);
	return skill
		? {
				mode: intent.mode,
				skill: { id: skill.id, name: skill.name, practicable: skill.practicable }
			}
		: null;
}

/** The start screen: what can be started, with the skills to practise. */
async function loadStartPage(
	deps: StudyDeps,
	user: { id: string },
	course: Course,
	intent: StudyIntent | undefined
): Promise<StudyPage> {
	const { db } = deps;
	const [items, proofs, skills, settings] = await Promise.all([
		listActiveItemsWithSkill(db, course.id),
		listActiveProofItems(db, course.id),
		listSkills(db, course.id),
		loadStudySettings(db, user.id, course.id)
	]);
	const withTasks = new Set(items.map((entry) => entry.skillId));
	const startSkills: StartSkill[] = skills
		.filter((skill) => skill.status !== 'retired' && skill.status !== 'draft')
		.map((skill) => ({
			id: skill.id,
			name: skill.name,
			status: skill.status,
			practicable: withTasks.has(skill.id)
		}));
	return {
		state: 'start',
		course: { id: course.id, title: course.title },
		taskCount: items.length,
		proofs: proofs.length,
		skills: startSkills,
		exam: { available: items.length > 0, near: examIsNear(settings.examDate, Date.now()) },
		intent: intentOf(intent, startSkills)
	};
}

/**
 * The page of the study route: the start screen, or the open session in the screen of its mode.
 * A session has one mode; the mode decides the loader (see `modes.ts`).
 */
export async function loadStudyPage(
	deps: StudyDeps,
	user: User,
	courseId: string,
	sessionId: string | null,
	intent?: StudyIntent
): Promise<StudyPage> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const language = contentLanguage(course);
	const session =
		sessionId === null
			? await findOpenSession(db, user!.id, course.id)
			: await ownedSession(db, user!, course, sessionId);
	if (!session) return loadStartPage(deps, user!, course, intent);
	const load = modeLoader(session.mode);
	if (!load) error(404, 'Not found');
	return load({ deps, user: user!, course, session, language });
}

/** The task player: check and practice sessions. */
async function loadTaskSession(context: ModeContext): Promise<StudyPage> {
	const { deps, user, course, language } = context;
	const { db } = deps;
	let session = context.session;
	const mode = session.mode as StudyMode;
	let plan = parsePlan(session.plan);
	const attempts = await listSessionAttempts(db, session.id);
	if (mode === 'practice') {
		({ session, plan } = plan.relearning
			? await extendRelearningPlan(db, session, plan, attempts)
			: await extendPracticePlan(db, session, plan, attempts));
	}
	const byItem = new Map(attempts.map((attempt) => [attempt.itemId, attempt]));
	const pending = attempts.find((attempt) => attempt.outcome === 'pending');
	// A test-out ends at the mistake one beyond what it allows, with the tasks after it unasked.
	const failedOut = plan.testOut !== null && testOutFailed(plan.testOut, attempts);
	// An item that was suspended after the session was planned is not served; the session goes on.
	let nextId = failedOut ? undefined : pending?.itemId;
	let nextItem: ServerItem | undefined;
	if (nextId === undefined && !failedOut) {
		for (const id of plan.itemIds) {
			if (byItem.has(id)) continue;
			const candidate = await findServerItem(db, id);
			if (candidate && candidate.courseId === course.id && candidate.status === 'active') {
				nextId = id;
				nextItem = candidate;
				break;
			}
		}
	}
	const progress = plan.itemIds.flatMap((id) => {
		const attempt = byItem.get(id);
		return attempt ? [attempt.outcome] : [];
	});

	let current: CurrentTask | null = null;
	if (nextId !== undefined) {
		const item = nextItem ?? (await findServerItem(db, nextId));
		if (item && item.courseId === course.id) {
			const attempt = byItem.get(nextId);
			current = taskOf(
				item,
				plan.itemIds.indexOf(nextId) + 1,
				language,
				attempt ? await stateOf(deps, user, attempt, item, language) : null,
				mode === 'practice' ? hintStateOf(item, hintRungIn(plan, nextId), language) : null
			);
		}
	}

	const finished = current === null;
	let next: string | null = null;
	if (finished) next = (await advanceFrom(db, course, session))?.id ?? null;
	const skill =
		plan.skillId === null
			? null
			: (await listSkills(db, course.id)).find((s) => s.id === plan.skillId);
	return {
		state: 'session',
		mode,
		course: { id: course.id, title: course.title, locale: course.locale },
		sessionId: session.id,
		total:
			mode === 'practice' ? Math.max(plan.target ?? 0, plan.itemIds.length) : plan.itemIds.length,
		answered: byItem.size,
		progress,
		current,
		finished,
		game: { mode: (await getGameSetting(db, user.id)).mode, xp: await sessionXp(db, session.id) },
		next,
		practice:
			mode === 'practice' ? { skillName: skill?.name ?? null, difficulty: plan.difficulty } : null,
		lesson: plan.lesson ? { kind: plan.lesson.kind, round: plan.lesson.round } : null,
		testOut: plan.testOut
			? { mistakes: testOutMistakes(attempts), allowed: plan.testOut.maxMistakes }
			: null
	};
}

/** A mode with a screen of its own: introduction, diagnosis, mock. The screen is plugged in on the client. */
async function loadOtherMode(context: ModeContext): Promise<StudyPage> {
	const { deps, course, session } = context;
	const plan = parsePlan(session.plan);
	const skill =
		plan.skillId === null
			? undefined
			: (await listSkills(deps.db, course.id)).find((entry) => entry.id === plan.skillId);
	return {
		state: 'mode',
		mode: session.mode as 'introduce' | 'diagnose' | 'mock',
		course: { id: course.id, title: course.title, locale: course.locale },
		sessionId: session.id,
		skill: skill ? { id: skill.id, name: skill.name } : null,
		expertise: plan.expertise
	};
}

registerModeLoader('check', loadTaskSession);
registerModeLoader('practice', loadTaskSession);
registerModeLoader('introduce', loadOtherMode);
registerModeLoader('diagnose', loadOtherMode);
registerModeLoader('mock', loadOtherMode);

/**
 * The learner is done with a session that has no tasks of its own (an introduction): it ends
 * and the day goes on with the next session, if there is one.
 */
export async function completeSession(
	deps: StudyDeps,
	user: User,
	courseId: string,
	sessionId: string
): Promise<{ next: string | null; sessionId: string }> {
	const course = await studiedCourse(deps.db, user, courseId);
	const session = await ownedSession(deps.db, user!, course, sessionId);
	if (session.mode === 'check' || session.mode === 'practice') error(409, 'The session has tasks');
	const next = await advanceFrom(deps.db, course, session);
	return { next: next?.id ?? null, sessionId: session.id };
}

const uuid = z.uuid();
const bodySchema = z.strictObject({
	sessionId: uuid,
	itemId: uuid,
	confidence: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
	skipped: z.boolean().optional(),
	answer: z.unknown().optional(),
	durationMs: z.number().int().min(0).max(86_400_000).optional()
});

export function parseAnswerBody(body: unknown): AnswerBody {
	const parsed = bodySchema.safeParse(body);
	if (!parsed.success) error(400, 'The answer is not in the form the route reads');
	return parsed.data;
}

/**
 * The answer route: stores the answer as a pending attempt and checks it. The check of the
 * request has two seconds; when it cannot decide in them, the attempt stays pending and the
 * check is queued, and the person hears of the result on their event stream.
 *
 * Sending the same answer twice is one attempt: the second call returns what the first made.
 */
export async function submitAnswer(
	deps: StudyDeps,
	user: User,
	courseId: string,
	rawBody: unknown
): Promise<SubmitResult> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const body = parseAnswerBody(rawBody);
	const session = await ownedSession(db, user!, course, body.sessionId);
	if (session.mode !== 'check' && session.mode !== 'practice')
		error(409, 'The session has no tasks');
	if (session.endedAt !== null) error(409, 'The session is over');
	const plan = parsePlan(session.plan);
	if (!plan.itemIds.includes(body.itemId)) error(404, 'Not found');
	// Check mode asks for the confidence before the answer; practice does not.
	if (session.mode === 'check' && body.confidence === undefined && body.skipped !== true) {
		error(422, 'The confidence is missing');
	}
	const rung = session.mode === 'practice' ? hintRungIn(plan, body.itemId) : 0;
	const item = await findServerItem(db, body.itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	const language = contentLanguage(course);

	const existing = await findSessionItemAttempt(db, session.id, item.id);
	if (existing) return finish(deps, user!, course, item, existing, language);
	// A task that was suspended after the session was planned cannot be answered any more.
	if (item.status !== 'active') error(409, 'The task is not available');

	const skipped = body.skipped === true;
	let stored: StoredAnswer = { schema_version: 1, skipped: true };
	if (!skipped) {
		try {
			const value = toCheckerAnswer(item, body.answer);
			validateAnswer(item, value);
			stored = {
				schema_version: 1,
				value,
				display: displayOf(toClientItem(item).layout, body.answer)
			};
		} catch (caught) {
			if (caught instanceof AnswerShapeError) error(422, 'The answer does not fit the task');
			throw caught;
		}
	}

	let attempt: Attempt;
	try {
		attempt = await createAttempt(db, {
			userId: user!.id,
			courseId: course.id,
			itemId: item.id,
			studySessionId: session.id,
			mode: session.mode,
			answer: stored as never,
			modality: modalityOf[item.answerType],
			// Skipping counts as incorrect with confidence "guessing". Practice states none.
			confidence: session.mode === 'practice' ? undefined : skipped ? 1 : body.confidence,
			// The rung is the one the server counted; a hint costs no colour of the verdict, it
			// only decides whether the attempt counts toward the entry gate.
			hintRung: rung,
			revealed: revealsSolution(rung),
			// The tutor was asked before the answer: no entry gate, no level shift (C13, T5).
			tutored: session.mode === 'practice' && plan.tutored.includes(item.id),
			durationMs: body.durationMs
		});
	} catch (caught) {
		if (caught instanceof LearningError && caught.code === 'already_answered') {
			const again = await findSessionItemAttempt(db, session.id, item.id);
			if (again) return finish(deps, user!, course, item, again, language);
		}
		throw caught;
	}
	return finish(deps, user!, course, item, attempt, language);
}

/** Checks a pending attempt in the time of the request, or queues it. */
async function finish(
	deps: StudyDeps,
	user: { id: string; locale?: string },
	course: Course,
	item: ServerItem,
	attempt: Attempt,
	language: ContentLanguage
): Promise<SubmitResult> {
	let current = attempt;
	if (current.outcome === 'pending') {
		const outcome = await checkAttempt(deps.db, deps.check, current.id);
		if (outcome.kind === 'retry') {
			await deps.enqueueCheck({ attemptId: current.id, userId: user.id, courseId: course.id });
			return stateOf(deps, user, current, item, language);
		}
		current = outcome.attempt;
	}
	return stateOf(deps, user, current, item, language);
}

/** The state of one attempt, for the page that waits for the queued check. */
export async function loadAttemptState(
	deps: StudyDeps,
	user: User,
	courseId: string,
	attemptId: string
): Promise<AttemptState> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const attempt = /^[0-9a-f-]{36}$/i.test(attemptId) ? await findAttempt(db, attemptId) : undefined;
	if (!attempt || attempt.userId !== user!.id || attempt.courseId !== course.id) {
		error(404, 'Not found');
	}
	const item = await findServerItem(db, attempt.itemId);
	if (!item) error(404, 'Not found');
	return stateOf(deps, user!, attempt, item, contentLanguage(course));
}
