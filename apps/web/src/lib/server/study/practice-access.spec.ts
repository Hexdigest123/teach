import { isHttpError } from '@sveltejs/kit';
import { addFeedback, endStudySession, schema, settleAttempt, type Db } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { streamTutor } from '../tutor/service.ts';
import { takeHint } from './hints.ts';
import { startTodaySession } from './compose.ts';
import { loadPassage } from './passage.ts';
import { startPracticeSession } from './practice.ts';
import { rawAnswer } from './raw-answers.ts';
import {
	completeSession,
	loadAttemptState,
	loadStudyPage,
	submitAnswer,
	type StudyDeps
} from './service.ts';

// Who may ask the hint ladder, the tutor and the passage viewer for what. None of these calls
// reaches a model: the tutor is refused before the gateway is looked at.

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'down')),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

describe('access to practice', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let owner: { id: string };
	let member: { id: string };
	let stranger: { id: string };
	let courseId: string;
	let otherCourseId: string;
	let skillId: string;
	let sessionId: string;
	let itemId: string;

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await newUser('Owner');
		member = await newUser('Member');
		stranger = await newUser('Stranger');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		otherCourseId = (await seedM2Course(db, stranger.id)).course.id;
		await db.insert(schema.courseMember).values({ courseId, userId: member.id, role: 'learner' });
		skillId = (await db.select().from(schema.skill)).find(
			(skill) => skill.slug === 'arithmetic' && skill.courseId === courseId
		)!.id;
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		};
		const session = await startPracticeSession(deps, owner, courseId, {
			skillId,
			difficulty: 'auto',
			count: 3
		});
		sessionId = session.id;
		const page = await loadStudyPage(deps, owner, courseId, sessionId);
		if (page.state !== 'session' || !page.current) throw new Error('expected a task');
		itemId = page.current.item.id;
	});
	afterAll(async () => {
		await database.drop();
	});

	describe('the hint ladder', () => {
		it('asks for a signed-in person, and says the same 404 to every other person', async () => {
			const body = { sessionId, itemId };
			expect(await status(takeHint(deps, null, courseId, body))).toBe(401);
			expect(await status(takeHint(deps, stranger, courseId, body))).toBe(404);
			expect(await status(takeHint(deps, owner, otherCourseId, body))).toBe(404);
			// Another member of the course has no access to this person's session.
			expect(await status(takeHint(deps, member, courseId, body))).toBe(404);
			expect(await status(takeHint(deps, owner, 'not-an-id', body))).toBe(404);
		});

		it('refuses a body that does not fit, and a task that is not in the session', async () => {
			expect(await status(takeHint(deps, owner, courseId, { sessionId }))).toBe(422);
			expect(await status(takeHint(deps, owner, courseId, { sessionId, itemId, rung: 4 }))).toBe(
				422
			);
			expect(
				await status(takeHint(deps, owner, courseId, { sessionId, itemId: crypto.randomUUID() }))
			).toBe(404);
		});

		it('climbs one rung per request, never skips one, and stops at the solution', async () => {
			const rungs = await Promise.all(
				Array.from({ length: 6 }, () => takeHint(deps, owner, courseId, { sessionId, itemId }))
			);
			expect(rungs.map((result) => result.hints.used).sort()).toEqual([1, 2, 3, 4, 4, 4]);
			const top = rungs.find((result) => result.hints.used === 4)!.hints;
			expect(top.next).toBeNull();
			// The reference solution is given at the top rung, and only there.
			expect(top.given.at(-1)).toMatchObject({ rung: 4, kind: 'solution' });
			expect(top.given.at(-1)!.html).not.toBeNull();
			expect(top.given.slice(0, 3).every((hint) => hint.html === null)).toBe(true);
		});

		it('is recorded on the attempt: the top rung is a revealed solution', async () => {
			const page = await loadStudyPage(deps, owner, courseId, sessionId);
			if (page.state !== 'session' || !page.current) throw new Error('expected a task');
			expect(page.current.hints).toMatchObject({ used: 4, next: null });
			const key = m2Items.find(
				(candidate) => candidate.promptMd === page.current!.item.promptMd
			)!.key;
			await expect(
				submitAnswer(deps, owner, courseId, { sessionId, itemId, answer: rawAnswer(key, true) })
			).resolves.toBeDefined();
			const [attempt] = await db.select().from(schema.attempt);
			expect(attempt).toMatchObject({ hintRung: 4, revealed: true, mode: 'practice' });
		});

		it('is closed once the task is answered and once the session has ended', async () => {
			expect(await status(takeHint(deps, owner, courseId, { sessionId, itemId }))).toBe(409);
			await endStudySession(db, sessionId, { finished: false });
			const next = await startPracticeSession(deps, owner, courseId, {
				skillId,
				difficulty: 'auto'
			});
			const page = await loadStudyPage(deps, owner, courseId, next.id);
			if (page.state !== 'session' || !page.current) throw new Error('expected a task');
			await endStudySession(db, next.id, { finished: false });
			expect(
				await status(
					takeHint(deps, owner, courseId, { sessionId: next.id, itemId: page.current.item.id })
				)
			).toBe(409);
		});
	});

	describe('the tutor', () => {
		it("asks for a signed-in person, and refuses sessions that are not the person's own", async () => {
			const body = { sessionId, itemId, kind: 'chat', message: 'Hello' };
			expect(await status(streamTutor(deps, null, courseId, body))).toBe(401);
			expect(await status(streamTutor(deps, stranger, courseId, body))).toBe(404);
			expect(await status(streamTutor(deps, member, courseId, body))).toBe(404);
			expect(await status(streamTutor(deps, owner, otherCourseId, body))).toBe(404);
		});

		it('refuses a body that does not fit', async () => {
			const base = { sessionId, itemId };
			expect(await status(streamTutor(deps, owner, courseId, { ...base, kind: 'chat' }))).toBe(422);
			expect(await status(streamTutor(deps, owner, courseId, { ...base, kind: 'other' }))).toBe(
				422
			);
			expect(
				await status(
					streamTutor(deps, owner, courseId, { ...base, kind: 'chat', message: 'x'.repeat(2001) })
				)
			).toBe(422);
			expect(
				await status(
					streamTutor(deps, owner, courseId, {
						...base,
						kind: 'chat',
						message: 'Hi',
						rung: 4
					})
				)
			).toBe(422);
		});
	});

	describe('the end of a session without tasks', () => {
		it('refuses another person the end of a session that is not theirs', async () => {
			const own = await startTodaySession(deps, owner, courseId);
			expect(await status(completeSession(deps, null, courseId, own.id))).toBe(401);
			expect(await status(completeSession(deps, stranger, courseId, own.id))).toBe(404);
			expect(await status(completeSession(deps, member, courseId, own.id))).toBe(404);
			expect(await status(completeSession(deps, owner, otherCourseId, own.id))).toBe(404);
			// The session of the person is still open: nothing of the above ended it.
			expect((await loadStudyPage(deps, owner, courseId, own.id)).state).toBe('mode');
		});
	});

	describe('the passage viewer', () => {
		it('is for members of the course, and a passage that is not there is a 404 for everyone', async () => {
			const id = crypto.randomUUID();
			expect(await status(loadPassage(deps, null, courseId, id))).toBe(401);
			expect(await status(loadPassage(deps, stranger, courseId, id))).toBe(404);
			expect(await status(loadPassage(deps, owner, courseId, id))).toBe(404);
			expect(await status(loadPassage(deps, member, courseId, 'nope'))).toBe(404);
		});
	});

	describe('the citations of an explanation', () => {
		it('open a passage of the course for its members, and for nobody else', async () => {
			const [document] = await db
				.insert(schema.sourceDocument)
				.values({
					courseId,
					kind: 'lecture',
					filename: 'lecture-1.pdf',
					mime: 'application/pdf',
					bytes: 10,
					sha256: 'b'.repeat(64),
					storageKey: 'k'
				})
				.returning();
			const [chunk] = await db
				.insert(schema.sourceChunk)
				.values({
					documentId: document.id,
					courseId,
					ordinal: 1,
					pageFrom: 2,
					pageTo: 3,
					kind: 'theorem',
					contentMd: 'Let $x > 0$. Then $x^2 > 0$.',
					contentHash: 'h'
				})
				.returning();

			const passage = await loadPassage(deps, member, courseId, chunk.id);
			expect(passage).toMatchObject({
				id: chunk.id,
				filename: 'lecture-1.pdf',
				pageFrom: 2,
				pageTo: 3,
				documentId: document.id
			});
			// The lecturer's notation is set, by the same renderer as every other text.
			expect(passage.html).toContain('katex');
			expect(await status(loadPassage(deps, stranger, courseId, chunk.id))).toBe(404);
			// A passage of one course is not found through another course.
			expect(await status(loadPassage(deps, stranger, otherCourseId, chunk.id))).toBe(404);

			// The explanation of an attempt carries its citations to the verdict panel.
			const [attempt] = await db.select().from(schema.attempt);
			// The verifier of this file is down, so the attempt waits; the key decides it here.
			await settleAttempt(db, attempt.id, {
				source: 'key',
				outcome: 'correct',
				engineVersion: 'test'
			});
			await addFeedback(db, {
				attemptId: attempt.id,
				bodyMd: 'It rests on the lecture.',
				citations: {
					schema_version: 1,
					items: [
						{ passage_id: chunk.id, sentence: 'It rests on the lecture.' },
						{ passage_id: 'not an id' }
					]
				}
			});
			const state = await loadAttemptState(deps, owner, courseId, attempt.id);
			if (state.status !== 'resolved') throw new Error('expected a verdict');
			expect(state.verdict.explanation).toMatchObject({
				state: 'ready',
				citations: [{ passageId: chunk.id, sentence: 'It rests on the lecture.' }]
			});
		});
	});
});
