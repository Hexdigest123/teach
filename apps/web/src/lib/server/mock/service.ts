import { error } from '@sveltejs/kit';
import {
	calibratedBand,
	calibrationReport,
	compareBand,
	deadlineOf,
	gradeSitting,
	readinessBand,
	sittingState,
	toClientItem,
	type PartInput,
	type PartOutcome,
	type PolicyParams,
	type ServerItem
} from '@teach/core';
import {
	attemptedItemIds,
	createAttempt,
	createMockExam,
	createSitting,
	finishSittingSession,
	findMockExam,
	findServerItem,
	findSitting,
	LearningError,
	listCalibrationTaskIds,
	coursePolicyVersion,
	getPolicy,
	listGradedSittings,
	listMockExams,
	listMockParts,
	listServerItems,
	listSessionAttempts,
	listSittingAnswers,
	listSkillStates,
	listVerdicts,
	loadCalibrationCounts,
	markSittingGraded,
	markSittingSubmitted,
	primarySkillsOf,
	saveSelfPoints,
	saveSittingAnswer,
	skillNames,
	setMockExamStatus,
	startStudySession,
	type Attempt,
	type Course,
	type Db,
	type MockExam,
	type MockExamPart,
	type MockSitting,
	type MockSittingAnswer,
	type Versioned
} from '@teach/db';
import { belowMinimum, type Rubric } from '@teach/proofs';
import { recordZeroByRule, rubricOfItem } from '@teach/proofs/store';
import { AnswerShapeError, validateAnswer } from '@teach/verify';
import { checkAttempt, type StoredAnswer } from '@teach/verify/attempt';
import { z } from 'zod';
import type {
	CalibrationPage,
	MockCandidate,
	MockExamEntry,
	MockExamPage,
	MockListPage,
	PredictedBand,
	ResultPart,
	SittingLabel,
	SittingPart
} from '#lib/mock/types.ts';
import { renderMarkdown } from '../markdown.ts';
import { toCheckerAnswer, displayOf } from '../study/answer.ts';
import { contentLanguage, modalityOf, taskOf, type StudyDeps } from '../study/service.ts';
import { mayDoInCourse } from '../courses/access.ts';
import { countSessionInGame } from '../game/count.ts';
import { studiedCourse } from '../study/access.ts';

/** The study dependencies and the clock, which a test sets. */
export interface MockDeps extends StudyDeps {
	now(): Date;
	/**
	 * Queues the two assessments of a proof against its rubric (the proof screens' job). Present
	 * when the assessment is available; without it a proof part is graded by the learner's own
	 * points alone.
	 */
	enqueueAssessments?(target: {
		attemptId: string;
		userId: string;
		courseId: string;
	}): Promise<void>;
}

type User = { id: string; locale?: string } | null;

const uuid = z.uuid();

/** The most tasks a calibration exam holds. */
export const CALIBRATION_TASKS = 20;

const MAX_ANSWER_BYTES = 60_000;

interface Access {
	course: Course;
	canManage: boolean;
}

async function access(deps: MockDeps, user: User, courseId: string): Promise<Access> {
	const course = await studiedCourse(deps.db, user, courseId);
	return { course, canManage: await mayDoInCourse(deps.db, user!.id, course.id, 'manage_sources') };
}

function requireManager(access: Access): void {
	if (!access.canManage) error(403, 'Only the people who build the course may do this');
}

async function examOf(deps: MockDeps, access: Access, examId: string): Promise<MockExam> {
	const exam = uuid.safeParse(examId).success ? await findMockExam(deps.db, examId) : undefined;
	if (!exam || exam.courseId !== access.course.id) error(404, 'Not found');
	// A learner never learns of an exam that is not ready.
	if (exam.status !== 'ready' && !access.canManage) error(404, 'Not found');
	return exam;
}

const plainLabel = (promptMd: string): string => {
	const line = promptMd.replaceAll('$', '').replace(/\s+/g, ' ').trim();
	return line.length > 90 ? `${line.slice(0, 89)}…` : line;
};

// -- the list ---------------------------------------------------------------------------------

const labelOf = (sitting: MockSitting | undefined): SittingLabel =>
	sitting === undefined
		? 'none'
		: sitting.submittedAt === null
			? 'open'
			: sitting.gradedAt === null
				? 'grading'
				: 'graded';

export async function loadMockList(
	deps: MockDeps,
	user: User,
	courseId: string
): Promise<MockListPage> {
	const a = await access(deps, user, courseId);
	const { db } = deps;
	const exams = await listMockExams(db, a.course.id, a.canManage ? {} : { status: 'ready' });
	const entries: MockExamEntry[] = [];
	for (const exam of exams) {
		const sitting = await findSitting(db, exam.id, user!.id);
		// A sitting that ran out of time is finished by looking at it.
		if (sitting && sitting.submittedAt === null && deps.now() >= sitting.deadlineAt) {
			await settleSitting(deps, user!, a.course, exam, sitting);
		}
		const current = sitting && (await findSitting(db, exam.id, user!.id));
		entries.push({
			id: exam.id,
			title: exam.title,
			durationMinutes: exam.durationMinutes,
			totalPoints: exam.totalPoints,
			partCount: exam.partCount,
			status: exam.status,
			sitting: labelOf(current),
			percent:
				current?.pointsAwarded != null && current.totalPoints > 0
					? Math.round((current.pointsAwarded / current.totalPoints) * 1000) / 10
					: null
		});
	}
	let candidates: MockCandidate[] = [];
	if (a.canManage) {
		const items = await listServerItems(db, a.course.id, { status: 'active' });
		candidates = items.map((item) => ({
			id: item.id,
			label: plainLabel(item.promptMd),
			answerType: item.answerType
		}));
	}
	return {
		course: { id: a.course.id, title: a.course.title },
		canManage: a.canManage,
		exams: entries,
		candidates,
		calibrationTasks: (await listCalibrationTaskIds(db, a.course.id)).length
	};
}

// -- creating an exam -------------------------------------------------------------------------

const createSchema = z.strictObject({
	title: z.string().trim().min(1).max(200),
	durationMinutes: z.number().int().min(1).max(600),
	parts: z
		.array(
			z.strictObject({
				itemId: uuid,
				points: z.number().positive().max(1000),
				grading: z.enum(['checker', 'self']).optional()
			})
		)
		.min(1)
		.max(100)
});

export type CreateExamBody = z.infer<typeof createSchema>;

/** Reads the form of the new exam: `title`, `duration`, and for each chosen task `item` with `points-<id>`. */
const text = (value: FormDataEntryValue | null): string => (typeof value === 'string' ? value : '');

export function parseCreateForm(form: FormData): unknown {
	const items = form.getAll('item').filter((value): value is string => typeof value === 'string');
	return {
		title: text(form.get('title')),
		durationMinutes: Number(form.get('duration')),
		parts: items.map((itemId) => ({
			itemId,
			points: Number(form.get(`points-${itemId}`))
		}))
	};
}

/** Builds a mock exam from items of the course and makes it ready. Owners and editors only. */
export async function createExam(
	deps: MockDeps,
	user: User,
	courseId: string,
	rawBody: unknown
): Promise<MockExam> {
	const a = await access(deps, user, courseId);
	requireManager(a);
	const parsed = createSchema.safeParse(rawBody);
	if (!parsed.success) error(422, 'The exam is not in the form the route reads');
	let exam: MockExam;
	try {
		exam = await createMockExam(deps.db, {
			courseId: a.course.id,
			title: parsed.data.title,
			durationMinutes: parsed.data.durationMinutes,
			createdBy: user!.id,
			parts: parsed.data.parts
		});
	} catch (caught) {
		if (caught instanceof LearningError) error(422, 'A task of the exam cannot be used');
		throw caught;
	}
	await setMockExamStatus(deps.db, exam.id, 'ready');
	return { ...exam, status: 'ready' };
}

// -- the band predicted before a sitting ------------------------------------------------------

/**
 * The readiness band for the exam at the moment it is started, from the skill states of the
 * learner and the points of each skill in the exam; shifted by the misses of earlier sittings.
 */
export async function predictBand(
	deps: MockDeps,
	userId: string,
	exam: Pick<MockExam, 'courseId'>,
	parts: MockExamPart[],
	at: Date
): Promise<PredictedBand & { schema_version: 1; uncalibrated: { expected: number } }> {
	const { db } = deps;
	const primary = await primarySkillsOf(
		db,
		parts.map((part) => part.itemId)
	);
	const weights = new Map<string, number>();
	for (const part of parts) {
		const skillId = primary.get(part.itemId);
		if (skillId) weights.set(skillId, (weights.get(skillId) ?? 0) + part.points);
	}
	const states = new Map(
		(await listSkillStates(db, userId, exam.courseId)).map((row) => [row.skillId, row])
	);
	const policy = await getPolicy(db, await coursePolicyVersion(db, exam.courseId));
	if (!policy) error(500, 'The policy of the course is missing');
	const rules = (policy.params as PolicyParams).readiness;
	const base = readinessBand(
		[...weights].map(([skillId, weight]) => ({
			weight,
			card: states.get(skillId)?.counters.card ?? null,
			reps: states.get(skillId)?.reps ?? 0
		})),
		at.getTime(),
		rules
	);
	const history = (await listGradedSittings(db, userId, exam.courseId)).flatMap((sitting) => {
		const stored = sitting.predictedBand as { uncalibrated?: { expected?: number } };
		const expected = stored.uncalibrated?.expected;
		return typeof expected === 'number' && sitting.pointsAwarded !== null && sitting.totalPoints > 0
			? [{ expected, percent: (sitting.pointsAwarded / sitting.totalPoints) * 100 }]
			: [];
	});
	const band = calibratedBand(base, history, rules);
	return {
		schema_version: 1,
		...band,
		uncalibrated: { expected: base.expected }
	};
}

// -- starting, saving, submitting -------------------------------------------------------------

/** Starts the one sitting of the person, or returns the one that exists. */
export async function startSitting(
	deps: MockDeps,
	user: User,
	courseId: string,
	examId: string
): Promise<MockSitting> {
	const a = await access(deps, user, courseId);
	const exam = await examOf(deps, a, examId);
	if (exam.status !== 'ready') error(409, 'The exam is not ready');
	const existing = await findSitting(deps.db, exam.id, user!.id);
	if (existing) return existing;
	const parts = await listMockParts(deps.db, exam.id);
	if (parts.length === 0) error(409, 'The exam has no tasks');
	const now = deps.now();
	const predicted = await predictBand(deps, user!.id, exam, parts, now);
	const { sitting } = await createSitting(deps.db, {
		exam,
		userId: user!.id,
		startedAt: now,
		deadlineAt: new Date(deadlineOf(now.getTime(), exam.durationMinutes)),
		predictedBand: predicted as unknown as Versioned,
		itemIds: parts.map((part) => part.itemId)
	});
	return sitting;
}

const rawOf = (row: MockSittingAnswer | undefined): unknown =>
	row === undefined ? null : ((row.answer as { raw?: unknown }).raw ?? null);

/** Saves the answer to one part of the open sitting of the person. Refused after the end. */
export async function saveAnswer(
	deps: MockDeps,
	user: User,
	courseId: string,
	examId: string,
	rawBody: unknown
): Promise<{ savedAt: number }> {
	const body = z.strictObject({ partId: uuid, answer: z.unknown() }).safeParse(rawBody);
	if (!body.success) error(400, 'The answer is not in the form the route reads');
	if (JSON.stringify(body.data.answer ?? null).length > MAX_ANSWER_BYTES) {
		error(413, 'The answer is too long');
	}
	const a = await access(deps, user, courseId);
	const exam = await examOf(deps, a, examId);
	const sitting = await findSitting(deps.db, exam.id, user!.id);
	if (!sitting) error(404, 'Not found');
	const part = (await listMockParts(deps.db, exam.id)).find((p) => p.id === body.data.partId);
	if (!part) error(404, 'Not found');
	const now = deps.now();
	const saved = await saveSittingAnswer(deps.db, {
		sittingId: sitting.id,
		partId: part.id,
		answer: { schema_version: 1, raw: body.data.answer ?? null },
		now
	});
	if (!saved) error(409, 'The sitting is over');
	return { savedAt: now.getTime() };
}

/** Ends the sitting of the person now. */
export async function submitSitting(
	deps: MockDeps,
	user: User,
	courseId: string,
	examId: string
): Promise<void> {
	const a = await access(deps, user, courseId);
	const exam = await examOf(deps, a, examId);
	const sitting = await findSitting(deps.db, exam.id, user!.id);
	if (!sitting) error(404, 'Not found');
	await settleSitting(deps, user!, a.course, exam, sitting);
}

// -- grading ----------------------------------------------------------------------------------

/**
 * Brings a sitting as far as it can go: submitted (at the end of the time when that has passed),
 * every task of a checker part answered or skipped and checked, the points counted, and the
 * sitting graded once nothing is open. Safe to call again and from two requests at once.
 */
async function settleSitting(
	deps: MockDeps,
	user: { id: string; locale?: string },
	course: Course,
	exam: MockExam,
	sitting: MockSitting
): Promise<void> {
	const { db } = deps;
	const now = deps.now();
	const state = sittingState(
		{
			deadlineAt: sitting.deadlineAt.getTime(),
			submittedAt: sitting.submittedAt?.getTime() ?? null
		},
		now.getTime()
	);
	if (state !== 'submitted') {
		const at = state === 'expired' ? sitting.deadlineAt : now;
		await markSittingSubmitted(db, sitting.id, at);
		await finishSittingSession(db, sitting.studySessionId, at);
		// The sitting's session is finished: it counts in the game layer like every finished session
		// (its goal day, streak and quests; its XP only when the game policy of the course gives a
		// sitting any). Counting again, or the rebuild, changes nothing.
		await countSessionInGame(db, sitting.studySessionId);
	}
	const parts = await listMockParts(db, exam.id);
	const answers = await listSittingAnswers(db, sitting.id);
	const existing = new Map(
		(await listSessionAttempts(db, sitting.studySessionId)).map((attempt) => [
			attempt.itemId,
			attempt
		])
	);
	for (const part of parts) {
		if (part.grading !== 'checker') continue;
		let attempt: Attempt | undefined = existing.get(part.itemId);
		const item = await findServerItem(db, part.itemId);
		// A task that was suspended after the exam was built is not answered or checked any more.
		if (!item || item.status === 'suspended') continue;
		if (!attempt) {
			attempt = await createPartAttempt(deps, user.id, course.id, sitting, item, answers, part);
		}
		if (attempt && attempt.outcome === 'pending') {
			const outcome = await checkAttempt(db, deps.check, attempt.id).catch(() => null);
			if (outcome?.kind === 'retry') {
				await deps
					.enqueueCheck({ attemptId: attempt.id, userId: user.id, courseId: course.id })
					.catch(() => undefined);
			}
		}
	}
	// A part with a rubric goes to the AI assessment of the proof screens when that is available,
	// and is otherwise left to the learner's own points.
	if (deps.enqueueAssessments) {
		for (const part of parts) {
			if (part.grading !== 'self' || existing.has(part.itemId)) continue;
			const item = await findServerItem(db, part.itemId);
			const rubric = item ? rubricOfItem(item.key.checkerSpec) : null;
			const raw = rawOf(answers.find((row) => row.partId === part.id));
			if (!item || !rubric || item.answerType !== 'proof' || typeof raw !== 'string') continue;
			await assessProofPart(deps, user.id, course.id, sitting, item, rubric, raw);
		}
	}
	const grade = gradeSitting(await partInputs(db, sitting, parts));
	if (grade.open === 0) await markSittingGraded(db, sitting.id, grade.awarded, now);
}

/**
 * Stores the proof of a part as an attempt of the sitting and queues its assessments; an answer
 * that is too short gets zero by rule and no model is asked. Done once per part: a second call
 * finds the attempt and changes nothing.
 */
async function assessProofPart(
	deps: MockDeps,
	userId: string,
	courseId: string,
	sitting: MockSitting,
	item: ServerItem,
	rubric: Rubric,
	text: string
): Promise<void> {
	let attempt: Attempt;
	try {
		attempt = await createAttempt(deps.db, {
			userId,
			courseId,
			itemId: item.id,
			studySessionId: sitting.studySessionId,
			mode: 'mock',
			modality: 'text',
			answer: {
				schema_version: 1,
				value: text,
				display: [{ kind: 'text', text }]
			}
		});
	} catch (caught) {
		if (caught instanceof LearningError && caught.code === 'already_answered') return;
		throw caught;
	}
	if (belowMinimum(rubric, text)) {
		await deps.db.transaction((tx) => recordZeroByRule(tx, attempt.id, rubric));
		return;
	}
	await deps
		.enqueueAssessments?.({ attemptId: attempt.id, userId, courseId })
		.catch(() => undefined);
}

async function createPartAttempt(
	deps: MockDeps,
	userId: string,
	courseId: string,
	sitting: MockSitting,
	item: ServerItem,
	answers: MockSittingAnswer[],
	part: MockExamPart
): Promise<Attempt | undefined> {
	const raw = rawOf(answers.find((row) => row.partId === part.id));
	let stored: StoredAnswer = { schema_version: 1, skipped: true };
	if (raw !== null) {
		try {
			const value = toCheckerAnswer(item, raw);
			validateAnswer(item, value);
			stored = {
				schema_version: 1,
				value,
				display: displayOf(toClientItem(item).layout, raw)
			};
		} catch (caught) {
			// An answer that does not read as an answer counts as none.
			if (!(caught instanceof AnswerShapeError)) throw caught;
		}
	}
	try {
		return await createAttempt(deps.db, {
			userId,
			courseId,
			itemId: item.id,
			studySessionId: sitting.studySessionId,
			mode: 'mock',
			answer: stored as never,
			modality: modalityOf[item.answerType]
		});
	} catch (caught) {
		if (caught instanceof LearningError && caught.code === 'already_answered') {
			return (await listSessionAttempts(deps.db, sitting.studySessionId)).find(
				(attempt) => attempt.itemId === item.id
			);
		}
		throw caught;
	}
}

interface PartState extends PartInput {
	part: MockExamPart;
	selfPoints: number | null;
}

async function partStates(
	db: Db,
	sitting: MockSitting,
	parts: MockExamPart[]
): Promise<PartState[]> {
	const attempts = new Map(
		(await listSessionAttempts(db, sitting.studySessionId)).map((attempt) => [
			attempt.itemId,
			attempt
		])
	);
	const ownAttempts = attempts;
	const selfBy = new Map(
		(await listSittingAnswers(db, sitting.id)).map((row) => [row.partId, row.selfPoints])
	);
	const states: PartState[] = [];
	for (const part of parts) {
		const selfPoints = selfBy.get(part.id) ?? null;
		let outcome: PartOutcome = 'pending';
		let score: number | null = null;
		let source: string | null = null;
		const attempt = part.grading === 'checker' ? attempts.get(part.itemId) : undefined;
		if (part.grading === 'checker' && !attempt) {
			// A task that was suspended has no checker verdict to wait for: the person may give points.
			const suspended = (await findServerItem(db, part.itemId))?.status === 'suspended';
			if (suspended) outcome = 'inconclusive';
		}
		if (attempt) {
			outcome = attempt.outcome;
			source = attempt.outcomeSource;
			if (outcome === 'partial') {
				const verdicts = await listVerdicts(db, attempt.id);
				score =
					(
						verdicts.findLast((verdict) => verdict.source === attempt.outcomeSource) ??
						verdicts.at(-1)
					)?.score ?? 0;
			}
		}
		if (part.grading === 'self') {
			// The AI assessment of a proof decides when its two assessors agreed; otherwise the
			// learner's own points do, as for every part no checker decides.
			const proof = ownAttempts.get(part.itemId);
			const ai = proof
				? (await listVerdicts(db, proof.id)).findLast((verdict) => verdict.source === 'ai')
				: undefined;
			if (ai && ai.outcome !== 'inconclusive') {
				outcome = ai.outcome;
				score = ai.score ?? 0;
				source = 'ai';
			}
		}
		if (
			source !== 'ai' &&
			(part.grading === 'self' || outcome === 'inconclusive') &&
			selfPoints !== null
		) {
			const ratio = Math.min(1, Math.max(0, selfPoints / part.points));
			outcome = ratio >= 1 ? 'correct' : ratio <= 0 ? 'incorrect' : 'partial';
			score = ratio;
			source = 'self';
		}
		states.push({ partId: part.id, points: part.points, outcome, score, source, part, selfPoints });
	}
	return states;
}

async function partInputs(
	db: Db,
	sitting: MockSitting,
	parts: MockExamPart[]
): Promise<PartInput[]> {
	return (await partStates(db, sitting, parts)).map(
		({ partId, points, outcome, score, source }) => ({ partId, points, outcome, score, source })
	);
}

/** The points a person gives themselves for a part that has no checker verdict. */
export async function selfAssess(
	deps: MockDeps,
	user: User,
	courseId: string,
	examId: string,
	rawBody: unknown
): Promise<void> {
	const body = z
		.strictObject({ partId: uuid, points: z.number().min(0).max(1000) })
		.safeParse(rawBody);
	if (!body.success) error(400, 'The points are not in the form the route reads');
	const a = await access(deps, user, courseId);
	const exam = await examOf(deps, a, examId);
	const sitting = await findSitting(deps.db, exam.id, user!.id);
	if (!sitting) error(404, 'Not found');
	if (sitting.submittedAt === null) error(409, 'The sitting is not over');
	const parts = await listMockParts(deps.db, exam.id);
	const state = (await partStates(deps.db, sitting, parts)).find(
		(entry) => entry.partId === body.data.partId
	);
	if (!state) error(404, 'Not found');
	const eligible =
		state.source !== 'ai' &&
		(state.part.grading === 'self' ||
			state.outcome === 'inconclusive' ||
			(state.source === 'self' && state.part.grading === 'checker'));
	if (!eligible) error(409, 'The task has a verdict');
	const saved = await saveSelfPoints(deps.db, {
		sittingId: sitting.id,
		partId: state.partId,
		points: body.data.points,
		now: deps.now()
	});
	if (!saved) error(409, 'The points cannot be saved');
	await settleSitting(deps, user!, a.course, exam, sitting);
}

// -- the page of one exam ---------------------------------------------------------------------

const summaryOf = (exam: MockExam, partCount: number) => ({
	id: exam.id,
	title: exam.title,
	durationMinutes: exam.durationMinutes,
	totalPoints: exam.totalPoints,
	partCount
});

export async function loadMockExam(
	deps: MockDeps,
	user: User,
	courseId: string,
	examId: string
): Promise<MockExamPage> {
	const a = await access(deps, user, courseId);
	const { db } = deps;
	const exam = await examOf(deps, a, examId);
	const parts = await listMockParts(db, exam.id);
	const summary = summaryOf(exam, parts.length);
	const course = { id: a.course.id, title: a.course.title, locale: a.course.locale };
	let sitting = await findSitting(db, exam.id, user!.id);
	if (!sitting) {
		return {
			state: 'start',
			course: { id: course.id, title: course.title },
			exam: summary,
			overview: a.canManage
				? parts.map((part) => ({
						ordinal: part.ordinal,
						points: part.points,
						grading: part.grading
					}))
				: null
		};
	}

	const language = contentLanguage(a.course);
	const now = deps.now();
	if (sitting.submittedAt === null && now < sitting.deadlineAt) {
		const answers = new Map(
			(await listSittingAnswers(db, sitting.id)).map((row) => [row.partId, row])
		);
		const sittingParts: SittingPart[] = [];
		for (const part of parts) {
			const item = await findServerItem(db, part.itemId);
			if (!item || item.status === 'suspended') continue;
			sittingParts.push({
				id: part.id,
				ordinal: part.ordinal,
				points: part.points,
				task: taskOf(item, part.ordinal, language, null),
				saved: rawOf(answers.get(part.id))
			});
		}
		return {
			state: 'sitting',
			course,
			exam: summary,
			deadlineAt: sitting.deadlineAt.getTime(),
			serverNow: now.getTime(),
			parts: sittingParts
		};
	}

	await settleSitting(deps, user!, a.course, exam, sitting);
	sitting = (await findSitting(db, exam.id, user!.id))!;
	const states = await partStates(db, sitting, parts);
	const grade = gradeSitting(states);
	const resultParts: ResultPart[] = [];
	for (const [index, state] of states.entries()) {
		const item = await findServerItem(db, state.part.itemId);
		const awarded = grade.parts[index].awarded;
		resultParts.push({
			id: state.partId,
			ordinal: state.part.ordinal,
			points: state.points,
			awarded,
			outcome: state.outcome,
			source: state.source,
			grading: state.part.grading,
			selfAssessable:
				state.source !== 'ai' &&
				(state.part.grading === 'self' ||
					state.outcome === 'inconclusive' ||
					(state.source === 'self' && state.part.grading === 'checker')),
			selfPoints: state.selfPoints,
			promptHtml: item ? renderMarkdown(item.promptMd, language) : null,
			referenceHtml: item?.key.referenceSolutionMd
				? renderMarkdown(item.key.referenceSolutionMd, language)
				: null
		});
	}
	const predicted = sitting.predictedBand as unknown as PredictedBand;
	return {
		state: 'result',
		course,
		exam: summary,
		parts: resultParts,
		awarded: grade.awarded,
		total: grade.total,
		percent: grade.percent,
		open: grade.open,
		final: grade.open === 0,
		predicted: {
			low: predicted.low,
			high: predicted.high,
			expected: predicted.expected,
			thinSkills: predicted.thinSkills,
			skills: predicted.skills,
			calibrated: predicted.calibrated,
			...(predicted.sittingsNeeded === undefined
				? {}
				: { sittings: predicted.sittings ?? 0, sittingsNeeded: predicted.sittingsNeeded })
		},
		comparison: grade.open === 0 ? compareBand(predicted, grade.percent) : null
	};
}

// -- calibration ------------------------------------------------------------------------------

/**
 * A calibration exam: the original tasks of old exams, in exam mode (a check session: one answer
 * each, no hints), those the person has not seen first. Played in the session player.
 */
export async function startCalibrationExam(
	deps: MockDeps,
	user: User,
	courseId: string
): Promise<string> {
	const a = await access(deps, user, courseId);
	const tasks = await listCalibrationTaskIds(deps.db, a.course.id);
	if (tasks.length === 0) error(409, 'The course has no original exam tasks');
	const seen = await attemptedItemIds(deps.db, user!.id, a.course.id);
	const ordered = [
		...tasks.filter((task) => !seen.has(task.itemId)),
		...tasks.filter((task) => seen.has(task.itemId))
	];
	const session = await startStudySession(deps.db, {
		userId: user!.id,
		courseId: a.course.id,
		mode: 'check',
		plan: {
			schema_version: 1,
			itemIds: ordered.slice(0, CALIBRATION_TASKS).map((task) => task.itemId)
		}
	});
	return session.id;
}

/** The report of variant difficulty against exam tasks, for the people who build the course. */
export async function loadCalibration(
	deps: MockDeps,
	user: User,
	courseId: string
): Promise<CalibrationPage> {
	const a = await access(deps, user, courseId);
	const { db } = deps;
	const calibrationTasks = (await listCalibrationTaskIds(db, a.course.id)).length;
	if (!a.canManage) {
		return {
			course: { id: a.course.id, title: a.course.title },
			canManage: false,
			rows: [],
			calibrationTasks
		};
	}
	const names = await skillNames(db, a.course.id);
	const rows = calibrationReport(await loadCalibrationCounts(db, a.course.id)).map((row) => ({
		skillId: row.skillId,
		name: names.get(row.skillId) ?? row.skillId,
		variantRate: row.variantRate,
		examRate: row.examRate,
		variantAttempts: row.variantAttempts,
		examAttempts: row.examAttempts,
		gap: row.gap,
		deviation: row.deviation
	}));
	return {
		course: { id: a.course.id, title: a.course.title },
		canManage: true,
		rows,
		calibrationTasks
	};
}
