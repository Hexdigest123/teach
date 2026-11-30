import { error } from '@sveltejs/kit';
import { toClientItem, type AnswerType, type Modality, type ServerItem } from '@teach/core';
import {
	createAttempt,
	findSessionItemAttempt,
	findStudySession,
	LearningError,
	type Attempt,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import { AnswerShapeError, validateAnswer } from '@teach/verify';
import { checkAttempt, type StoredAnswer } from '@teach/verify/attempt';
import type { AnswerBody } from '#lib/study/types.ts';
import { displayOf, toCheckerAnswer } from '../study/answer.ts';
import type { StudyDeps } from '../study/service.ts';

const modalityOf: Record<AnswerType, Modality> = {
	math: 'math',
	matrix: 'math',
	set: 'math',
	steps: 'math',
	choice: 'choice',
	ordering: 'choice',
	gaps: 'choice',
	code: 'code'
};

const idShape = /^[0-9a-f-]{36}$/i;

/** The session of a person in a course, or the one 404 that every other case gets. */
export async function ownedSession(
	db: Db,
	user: { id: string },
	course: Pick<Course, 'id'>,
	sessionId: string
): Promise<StudySession> {
	const session = idShape.test(sessionId) ? await findStudySession(db, sessionId) : undefined;
	if (!session || session.userId !== user.id || session.courseId !== course.id) {
		error(404, 'Not found');
	}
	return session;
}

/**
 * Stores the answer to one task as an attempt of the given mode and checks it. The check of the
 * request has two seconds; when it cannot decide in them the check is queued. Answering the same
 * task twice in a mode with one answer per task returns the first attempt.
 */
export async function storeAnswer(
	deps: StudyDeps,
	user: { id: string },
	course: Pick<Course, 'id'>,
	session: StudySession,
	item: ServerItem,
	body: AnswerBody,
	mode: 'diagnose' | 'introduce',
	existing: Attempt | undefined
): Promise<Attempt> {
	const { db } = deps;
	if (existing) return existing;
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
			userId: user.id,
			courseId: course.id,
			itemId: item.id,
			studySessionId: session.id,
			mode,
			answer: stored as never,
			modality: modalityOf[item.answerType],
			// "I don't know" is an honest answer: incorrect, with confidence "guessing".
			confidence: skipped ? 1 : body.confidence,
			durationMs: body.durationMs
		});
	} catch (caught) {
		if (caught instanceof LearningError && caught.code === 'already_answered') {
			const again = await findSessionItemAttempt(db, session.id, item.id);
			if (again) return again;
		}
		throw caught;
	}
	const outcome = await checkAttempt(db, deps.check, attempt.id);
	if (outcome.kind === 'retry') {
		await deps.enqueueCheck({ attemptId: attempt.id, userId: user.id, courseId: course.id });
		return attempt;
	}
	return outcome.attempt;
}
