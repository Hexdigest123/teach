import {
	type AnswerType,
	type MockExamStatus,
	type MockGrading,
	type KindCount,
	type SkillCalibrationInput
} from '@teach/core';
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	attempt,
	item,
	itemSkill,
	itemTemplate,
	mockExam,
	mockExamPart,
	mockSitting,
	mockSittingAnswer,
	skill,
	studySession,
	type Versioned
} from '../schema';
import { violatedConstraint } from './errors';
import { createItem, findServerItem } from './item';
import { LearningError } from './learning-error';
import { startStudySession } from './study-session';

export type MockExam = typeof mockExam.$inferSelect;
export type MockExamPart = typeof mockExamPart.$inferSelect;
export type MockSitting = typeof mockSitting.$inferSelect;
export type MockSittingAnswer = typeof mockSittingAnswer.$inferSelect;

export interface NewMockPart {
	/** An item of the course; the exam gets a frozen, held-out copy of it. */
	itemId: string;
	points: number;
	grading?: MockGrading;
}

export interface NewMockExam {
	courseId: string;
	title: string;
	durationMinutes: number;
	createdBy: string | null;
	sourceDocumentId?: string | null;
	parts: NewMockPart[];
}

/**
 * Builds a mock exam from items of the course. Every task is copied into an item of its own that
 * is held out and retired, so that the exam does not change when the original is edited and no
 * list of the items of the course contains it. The copy keeps the skills of the original.
 */
export async function createMockExam(db: Executor, input: NewMockExam): Promise<MockExam> {
	if (input.parts.length === 0) throw new LearningError('invalid', 'a mock exam needs a part');
	return db.transaction(async (tx) => {
		const [exam] = await tx
			.insert(mockExam)
			.values({
				courseId: input.courseId,
				sourceDocumentId: input.sourceDocumentId ?? null,
				title: input.title.trim(),
				durationMinutes: input.durationMinutes,
				createdBy: input.createdBy
			})
			.returning();
		let ordinal = 0;
		let total = 0;
		for (const part of input.parts) {
			const original = await findServerItem(tx, part.itemId);
			if (!original || original.courseId !== input.courseId || original.heldout) {
				throw new LearningError('not_found', 'item not found');
			}
			const links = await tx
				.select({ skillId: itemSkill.skillId, role: itemSkill.role })
				.from(itemSkill)
				.where(eq(itemSkill.itemId, original.id));
			if (links.length === 0) throw new LearningError('invalid', 'the item has no skill');
			const copy = await createItem(tx, {
				templateId: original.templateId,
				variantKey: `mock-${exam!.id}-${ordinal + 1}`,
				answerType: original.answerType,
				promptMd: original.promptMd,
				params: original.key.params,
				expected: original.key.expected,
				checkerSpec: original.key.checkerSpec,
				referenceSolutionMd: original.key.referenceSolutionMd,
				hints: original.key.hints,
				choices: original.choices,
				tests: original.tests,
				expectedSeconds: original.expectedSeconds,
				source: 'exam',
				heldout: true,
				status: 'retired',
				skills: links
			});
			ordinal += 1;
			total += part.points;
			await tx.insert(mockExamPart).values({
				mockExamId: exam!.id,
				courseId: input.courseId,
				itemId: copy.id,
				ordinal,
				points: part.points,
				grading:
					part.grading ??
					((original.key.checkerSpec as { primitive?: string }).primitive === 'rubric'
						? 'self'
						: 'checker')
			});
		}
		const [done] = await tx
			.update(mockExam)
			.set({ totalPoints: total })
			.where(eq(mockExam.id, exam!.id))
			.returning();
		return done!;
	});
}

export async function setMockExamStatus(
	db: Executor,
	examId: string,
	status: MockExamStatus
): Promise<void> {
	await db.update(mockExam).set({ status }).where(eq(mockExam.id, examId));
}

export async function findMockExam(db: Executor, examId: string): Promise<MockExam | undefined> {
	const [row] = await db.select().from(mockExam).where(eq(mockExam.id, examId)).limit(1);
	return row;
}

export interface MockExamSummary extends MockExam {
	partCount: number;
}

/** The mock exams of a course, newest first, with their number of parts. Nothing of their content. */
export async function listMockExams(
	db: Executor,
	courseId: string,
	options: { status?: MockExamStatus } = {}
): Promise<MockExamSummary[]> {
	const rows = await db
		.select()
		.from(mockExam)
		.where(
			and(
				eq(mockExam.courseId, courseId),
				options.status === undefined ? undefined : eq(mockExam.status, options.status)
			)
		)
		.orderBy(desc(mockExam.createdAt), desc(mockExam.id));
	if (rows.length === 0) return [];
	const counts = await db
		.select({ examId: mockExamPart.mockExamId, count: sql<number>`count(*)::int` })
		.from(mockExamPart)
		.where(
			inArray(
				mockExamPart.mockExamId,
				rows.map((row) => row.id)
			)
		)
		.groupBy(mockExamPart.mockExamId);
	const byExam = new Map(counts.map((row) => [row.examId, row.count]));
	return rows.map((row) => ({ ...row, partCount: byExam.get(row.id) ?? 0 }));
}

export async function listMockParts(db: Executor, examId: string): Promise<MockExamPart[]> {
	return db
		.select()
		.from(mockExamPart)
		.where(eq(mockExamPart.mockExamId, examId))
		.orderBy(asc(mockExamPart.ordinal));
}

/** The primary skill of each item, for weighing the band by the points of the exam. */
export async function primarySkillsOf(
	db: Executor,
	itemIds: string[]
): Promise<Map<string, string>> {
	if (itemIds.length === 0) return new Map();
	const rows = await db
		.select({ itemId: itemSkill.itemId, skillId: itemSkill.skillId })
		.from(itemSkill)
		.where(and(inArray(itemSkill.itemId, itemIds), eq(itemSkill.role, 'primary')));
	return new Map(rows.map((row) => [row.itemId, row.skillId]));
}

export async function findSitting(
	db: Executor,
	examId: string,
	userId: string
): Promise<MockSitting | undefined> {
	const [row] = await db
		.select()
		.from(mockSitting)
		.where(and(eq(mockSitting.mockExamId, examId), eq(mockSitting.userId, userId)))
		.limit(1);
	return row;
}

export interface NewSitting {
	exam: Pick<MockExam, 'id' | 'courseId' | 'durationMinutes' | 'totalPoints'>;
	userId: string;
	startedAt: Date;
	deadlineAt: Date;
	predictedBand: Versioned;
	/** The items of the parts in order: the plan of the study session the attempts belong to. */
	itemIds: string[];
}

/**
 * Starts the one sitting of a learner: a study session in mock mode for the attempts, and the
 * sitting with its fixed end and the band predicted before the first task. A second start returns
 * the sitting that exists.
 */
export async function createSitting(
	db: Executor,
	input: NewSitting
): Promise<{ sitting: MockSitting; created: boolean }> {
	try {
		return await db.transaction(async (tx) => {
			const session = await startStudySession(tx, {
				userId: input.userId,
				courseId: input.exam.courseId,
				mode: 'mock',
				plan: { schema_version: 1, itemIds: input.itemIds }
			});
			const [sitting] = await tx
				.insert(mockSitting)
				.values({
					mockExamId: input.exam.id,
					userId: input.userId,
					courseId: input.exam.courseId,
					studySessionId: session.id,
					startedAt: input.startedAt,
					deadlineAt: input.deadlineAt,
					totalPoints: input.exam.totalPoints,
					predictedBand: input.predictedBand
				})
				.returning();
			return { sitting: sitting!, created: true };
		});
	} catch (error) {
		if (violatedConstraint(error) === 'mock_sitting_once_unique') {
			const existing = await findSitting(db, input.exam.id, input.userId);
			if (existing) return { sitting: existing, created: false };
		}
		throw error;
	}
}

/**
 * Stores the answer to one part of an open sitting, replacing the one before. Returns false when
 * the sitting is over (submitted, or past its end at `now`): nothing is written then.
 */
export async function saveSittingAnswer(
	db: Executor,
	input: { sittingId: string; partId: string; answer: Versioned; now: Date }
): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [sitting] = await tx
			.select()
			.from(mockSitting)
			.where(eq(mockSitting.id, input.sittingId))
			.for('update')
			.limit(1);
		if (!sitting || sitting.submittedAt !== null || input.now >= sitting.deadlineAt) return false;
		await tx
			.insert(mockSittingAnswer)
			.values({
				sittingId: input.sittingId,
				partId: input.partId,
				answer: input.answer,
				savedAt: input.now
			})
			.onConflictDoUpdate({
				target: [mockSittingAnswer.sittingId, mockSittingAnswer.partId],
				set: { answer: input.answer, savedAt: input.now }
			});
		return true;
	});
}

export async function listSittingAnswers(
	db: Executor,
	sittingId: string
): Promise<MockSittingAnswer[]> {
	return db.select().from(mockSittingAnswer).where(eq(mockSittingAnswer.sittingId, sittingId));
}

/**
 * Marks the sitting as submitted, once: the first call wins and returns true, the others false.
 * `at` is the time of the submission, or the end of the sitting when the time ran out.
 */
export async function markSittingSubmitted(
	db: Executor,
	sittingId: string,
	at: Date
): Promise<boolean> {
	const rows = await db
		.update(mockSitting)
		.set({ submittedAt: at })
		.where(and(eq(mockSitting.id, sittingId), isNull(mockSitting.submittedAt)))
		.returning({ id: mockSitting.id });
	return rows.length > 0;
}

/** Records the points of a sitting whose parts are all decided; the first call wins. */
export async function markSittingGraded(
	db: Executor,
	sittingId: string,
	points: number,
	at: Date
): Promise<MockSitting | undefined> {
	const [row] = await db
		.update(mockSitting)
		.set({ pointsAwarded: points, gradedAt: at })
		.where(and(eq(mockSitting.id, sittingId), isNull(mockSitting.gradedAt)))
		.returning();
	return row;
}

export async function findSittingById(
	db: Executor,
	sittingId: string
): Promise<MockSitting | undefined> {
	const [row] = await db.select().from(mockSitting).where(eq(mockSitting.id, sittingId)).limit(1);
	return row;
}

/** The graded sittings of a learner in a course, oldest first: the history that calibrates the band. */
export async function listGradedSittings(
	db: Executor,
	userId: string,
	courseId: string
): Promise<MockSitting[]> {
	return db
		.select()
		.from(mockSitting)
		.where(
			and(
				eq(mockSitting.userId, userId),
				eq(mockSitting.courseId, courseId),
				isNotNull(mockSitting.gradedAt)
			)
		)
		.orderBy(asc(mockSitting.startedAt));
}

/** Ends the study session of a sitting, as finished, once its attempts exist. */
export async function finishSittingSession(
	db: Executor,
	sessionId: string,
	at: Date
): Promise<void> {
	await db
		.update(studySession)
		.set({ endedAt: at, finishedAt: at })
		.where(and(eq(studySession.id, sessionId), isNull(studySession.endedAt)));
}

/**
 * How many conclusive checks of the course were right, per skill, on generated variants and on the
 * original tasks of exams (items with source `exam` that are not held out), over all learners.
 */
export async function loadCalibrationCounts(
	db: Executor,
	courseId: string
): Promise<SkillCalibrationInput[]> {
	const rows = await db
		.select({
			skillId: itemSkill.skillId,
			source: item.source,
			attempts: sql<number>`count(*)::int`,
			correct: sql<number>`(count(*) filter (where ${attempt.outcome} = 'correct'))::int`
		})
		.from(attempt)
		.innerJoin(item, eq(item.id, attempt.itemId))
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.where(
			and(
				eq(attempt.courseId, courseId),
				eq(attempt.mode, 'check'),
				inArray(attempt.outcome, ['correct', 'incorrect', 'partial']),
				eq(item.heldout, false),
				inArray(item.source, ['generated', 'exam'])
			)
		)
		.groupBy(itemSkill.skillId, item.source);
	const none = (): KindCount => ({ attempts: 0, correct: 0 });
	const bySkill = new Map<string, SkillCalibrationInput>();
	for (const row of rows) {
		const entry = bySkill.get(row.skillId) ?? {
			skillId: row.skillId,
			variants: none(),
			exam: none()
		};
		const target = row.source === 'exam' ? entry.exam : entry.variants;
		target.attempts += row.attempts;
		target.correct += row.correct;
		bySkill.set(row.skillId, entry);
	}
	return [...bySkill.values()];
}

/**
 * The active, original exam tasks of a course that are check items (a `check` template) and not
 * held out: what the calibration exam draws from. An old exam task kept as a probe, a worked
 * example or a practice task is not a check.
 */
export async function listCalibrationTaskIds(
	db: Executor,
	courseId: string
): Promise<{ itemId: string; skillId: string; answerType: AnswerType }[]> {
	return db
		.select({
			itemId: item.id,
			skillId: itemSkill.skillId,
			answerType: item.answerType
		})
		.from(item)
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(item.source, 'exam'),
				eq(itemTemplate.purpose, 'check'),
				eq(item.heldout, false),
				eq(item.status, 'active')
			)
		)
		.orderBy(asc(item.createdAt), asc(item.id));
}

/**
 * Stores the points a learner gave themselves for one part of a submitted sitting. The row of the
 * part is made when the learner never typed an answer. Returns false when the sitting is not
 * submitted yet, or the points are above what the part is worth.
 */
export async function saveSelfPoints(
	db: Executor,
	input: { sittingId: string; partId: string; points: number; now: Date }
): Promise<boolean> {
	return db.transaction(async (tx) => {
		const [sitting] = await tx
			.select()
			.from(mockSitting)
			.where(eq(mockSitting.id, input.sittingId))
			.for('update')
			.limit(1);
		if (!sitting || sitting.submittedAt === null || sitting.gradedAt !== null) return false;
		const [part] = await tx
			.select()
			.from(mockExamPart)
			.where(eq(mockExamPart.id, input.partId))
			.limit(1);
		if (!part || part.mockExamId !== sitting.mockExamId) return false;
		if (input.points < 0 || input.points > part.points) return false;
		await tx
			.insert(mockSittingAnswer)
			.values({
				sittingId: input.sittingId,
				partId: input.partId,
				answer: { schema_version: 1, raw: null },
				savedAt: input.now,
				selfPoints: input.points,
				selfAssessedAt: input.now
			})
			.onConflictDoUpdate({
				target: [mockSittingAnswer.sittingId, mockSittingAnswer.partId],
				set: { selfPoints: input.points, selfAssessedAt: input.now }
			});
		return true;
	});
}

/** The items of the user in a course that already have an attempt in a check or practice, . */
export async function attemptedItemIds(
	db: Executor,
	userId: string,
	courseId: string
): Promise<Set<string>> {
	const rows = await db
		.selectDistinct({ itemId: attempt.itemId })
		.from(attempt)
		.where(and(eq(attempt.userId, userId), eq(attempt.courseId, courseId)));
	return new Set(rows.map((row) => row.itemId));
}

/** The names of the skills of a course, by id. */
export async function skillNames(db: Executor, courseId: string): Promise<Map<string, string>> {
	const rows = await db
		.select({ id: skill.id, name: skill.name })
		.from(skill)
		.where(eq(skill.courseId, courseId));
	return new Map(rows.map((row) => [row.id, row.name]));
}
