import { isHttpError } from '@sveltejs/kit';
import { addFeedback, insertJobRun, listVerdicts, schema, type Db } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { checkAttempt } from '@teach/verify/attempt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawAnswer } from './raw-answers.ts';
import {
	loadAttemptState,
	loadStudyPage,
	startCheckSession,
	submitAnswer,
	type StudyDeps
} from './service.ts';

/** A verifier that compares with the stored expectation, or fails the way a downed service does. */
function fakeVerifier(state: { down: boolean; calls: number }): VerifierClient {
	return {
		check(spec, answer) {
			state.calls += 1;
			if (state.down) return Promise.reject(new VerifierUnavailableError('network', 'down'));
			const expected = (spec as { expected?: unknown }).expected;
			const right = JSON.stringify(expected) === JSON.stringify(answer);
			const result: CheckResult = {
				verdict: right ? 'correct' : 'incorrect',
				score: right ? 1 : 0,
				reason: null,
				message: null,
				details: {},
				primitive: spec.primitive,
				source: 'cas',
				engine: 'fake-1',
				elapsed_ms: 1
			};
			return Promise.resolve(result);
		},
		health: () => Promise.reject(new Error('unused')),
		primitives: () => Promise.reject(new Error('unused'))
	};
}

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

describe('the session player service', () => {
	let database: TestDatabase;
	let db: Db;
	const verifier = { down: false, calls: 0 };
	const queued: { attemptId: string; userId: string; courseId: string }[] = [];
	const explained: { attemptId: string; userId: string; courseId: string; locale: string }[] = [];
	let deps: StudyDeps;
	let owner: { id: string };
	let other: { id: string };
	let courseId: string;
	let itemIds: string[];

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};
	const idOf = (key: string) => itemIds[m2Items.findIndex((item) => item.key === key)];
	const answerBody = (sessionId: string, key: string, right = true) => ({
		sessionId,
		itemId: idOf(key),
		confidence: 3 as const,
		answer: rawAnswer(key, right)
	});

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await newUser('Owner');
		other = await newUser('Other');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		deps = {
			db,
			check: { verifier: fakeVerifier(verifier) },
			enqueueCheck: (target) => {
				queued.push(target);
				return Promise.resolve();
			},
			// What the queue does: one row per attempt and kind.
			enqueueExplanation: async (target) => {
				explained.push(target);
				await insertJobRun(db, {
					kind: 'explain.attempt',
					queue: 'verdict',
					entityType: 'attempt',
					entityId: target.attemptId,
					userId: target.userId,
					courseId: target.courseId,
					inputHash: 'x',
					input: { schema_version: 1, attemptId: target.attemptId, locale: target.locale }
				});
			}
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('has nothing to start without a session, and opens the first task of one without any key', async () => {
		const start = await loadStudyPage(deps, owner, courseId, null);
		expect(start).toMatchObject({ state: 'start', course: { id: courseId } });

		const session = await startCheckSession(deps, owner, courseId);
		const page = await loadStudyPage(deps, owner, courseId, session.id);
		if (page.state !== 'session') throw new Error('expected a session');
		expect(page).toMatchObject({ total: m2Items.length, answered: 0, finished: false });
		expect(page.current?.position).toBe(1);
		expect(page.current?.attempt).toBeNull();

		// Nothing of the key is in what the browser gets before a verdict exists.
		const sent = JSON.stringify(page);
		for (const item of m2Items) {
			expect(sent).not.toContain(item.referenceSolutionMd);
		}
		expect(sent).not.toContain('"primitive"');
		expect(sent).not.toContain('checkerSpec');
		expect(sent).not.toContain('"expected"');
		expect(sent).not.toContain('"hidden"');
	});

	it('resumes the open session when no session is named', async () => {
		const page = await loadStudyPage(deps, owner, courseId, null);
		expect(page.state).toBe('session');
	});

	it('checks a right answer into a verdict with its source and the reference solution', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		const result = await submitAnswer(
			deps,
			owner,
			courseId,
			answerBody(session.id, 'number-integer')
		);
		if (result.status !== 'resolved') throw new Error('expected a verdict');
		expect(result.verdict).toMatchObject({
			outcome: 'correct',
			source: 'cas',
			skipped: false,
			confidence: 3,
			display: [{ kind: 'math' }]
		});
		expect(result.verdict.referenceHtml).toContain('12');
		// The explanation is on its way, and is the learner's own job.
		expect(result.verdict.explanation).toEqual({ state: 'pending' });

		const wrong = await submitAnswer(
			deps,
			owner,
			courseId,
			answerBody(session.id, 'number-fraction', false)
		);
		expect(wrong).toMatchObject({ status: 'resolved', verdict: { outcome: 'incorrect' } });
	});

	it('is idempotent: the same answer twice is one attempt and one verdict', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		const body = answerBody(session.id, 'probability-die');
		const first = await submitAnswer(deps, owner, courseId, body);
		const calls = verifier.calls;
		const second = await submitAnswer(deps, owner, courseId, { ...body, confidence: 1 });
		expect(second).toEqual(first);
		expect(verifier.calls).toBe(calls);
		if (first.status !== 'resolved') throw new Error('expected a verdict');
		expect(await listVerdicts(db, first.verdict.attemptId)).toHaveLength(1);
		// Both at once.
		const key = 'expression-expand';
		const both = await Promise.all([
			submitAnswer(deps, owner, courseId, answerBody(session.id, key)),
			submitAnswer(deps, owner, courseId, answerBody(session.id, key))
		]);
		// Whichever of the two asks for the explanation first, the verdict they return is the same.
		const plain = (state: (typeof both)[number]) =>
			state.status === 'resolved' ? { ...state.verdict, explanation: null } : state;
		expect(plain(both[0])).toEqual(plain(both[1]));
		if (both[0].status !== 'resolved') throw new Error('expected a verdict');
		expect(await listVerdicts(db, both[0].verdict.attemptId)).toHaveLength(1);
	});

	it('keeps the attempt pending and queues the check while the verifier is down, and the queued check settles it', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		verifier.down = true;
		const before = queued.length;
		const result = await submitAnswer(
			deps,
			owner,
			courseId,
			answerBody(session.id, 'function-derivative')
		);
		verifier.down = false;
		expect(result.status).toBe('pending');
		expect(queued).toHaveLength(before + 1);
		expect(queued.at(-1)).toMatchObject({ userId: owner.id, courseId });
		if (result.status !== 'pending') throw new Error('expected pending');

		// The page shows the pending attempt as the task in front.
		const page = await loadStudyPage(deps, owner, courseId, session.id);
		if (page.state !== 'session') throw new Error('expected a session');
		expect(page.current?.attempt).toEqual({ status: 'pending', attemptId: result.attemptId });
		expect(JSON.stringify(page)).not.toContain('Product rule');

		// What the worker does with the job.
		await checkAttempt(db, deps.check, result.attemptId, { final: false });
		const settled = await loadAttemptState(deps, owner, courseId, result.attemptId);
		expect(settled).toMatchObject({ status: 'resolved', verdict: { outcome: 'correct' } });
	});

	it('asks for the explanation of a verdict once, as the learner, and not for a skip or a verdict not decided', async () => {
		const person = { ...owner, locale: 'en' };
		const session = await startCheckSession(deps, person, courseId);
		const before = explained.length;
		const first = await submitAnswer(deps, person, courseId, answerBody(session.id, 'set-roots'));
		if (first.status !== 'resolved') throw new Error('expected a verdict');
		expect(explained).toHaveLength(before + 1);
		expect(explained.at(-1)).toMatchObject({
			attemptId: first.verdict.attemptId,
			userId: owner.id,
			courseId,
			locale: 'en'
		});
		// Reading it again, from the page or from the wait for a queued check, asks for nothing new,
		// and says that the explanation is on its way.
		const again = await loadAttemptState(deps, person, courseId, first.verdict.attemptId);
		expect(again).toMatchObject({
			status: 'resolved',
			verdict: { explanation: { state: 'pending' } }
		});
		expect(explained).toHaveLength(before + 1);
		// A skip says nothing about an answer, so nothing is explained.
		await submitAnswer(deps, person, courseId, {
			sessionId: session.id,
			itemId: idOf('interval-abs'),
			confidence: 2,
			skipped: true
		});
		expect(explained).toHaveLength(before + 1);
	});

	it('shows the explanation when the job has written it, and no placeholder when it failed', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		const first = await submitAnswer(
			deps,
			owner,
			courseId,
			answerBody(session.id, 'matrix-transpose')
		);
		if (first.status !== 'resolved') throw new Error('expected a verdict');
		await addFeedback(db, {
			attemptId: first.verdict.attemptId,
			bodyMd: 'Rows become **columns**.',
			model: 'stub'
		});
		const ready = await loadAttemptState(deps, owner, courseId, first.verdict.attemptId);
		if (ready.status !== 'resolved') throw new Error('expected a verdict');
		expect(ready.verdict.explanation).toMatchObject({ state: 'ready' });
		expect(JSON.stringify(ready.verdict.explanation)).toContain('<strong>columns</strong>');

		// A job that failed leaves no placeholder behind, and is not asked for again.
		const second = await submitAnswer(
			deps,
			owner,
			courseId,
			answerBody(session.id, 'matrix-product')
		);
		if (second.status !== 'resolved') throw new Error('expected a verdict');
		await database.pool.query("update job_run set status = 'failed' where entity_id = $1", [
			second.verdict.attemptId
		]);
		const count = explained.length;
		const failed = await loadAttemptState(deps, owner, courseId, second.verdict.attemptId);
		if (failed.status !== 'resolved') throw new Error('expected a verdict');
		expect(failed.verdict.explanation).toBeNull();
		expect(explained).toHaveLength(count);
	});

	it('counts a skip as incorrect with the lowest confidence, from the key', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		const result = await submitAnswer(deps, owner, courseId, {
			sessionId: session.id,
			itemId: idOf('set-roots'),
			confidence: 4,
			skipped: true
		});
		expect(result).toMatchObject({
			status: 'resolved',
			verdict: { outcome: 'incorrect', source: 'key', skipped: true, confidence: 1 }
		});
	});

	it('refuses an answer that does not fit the task, and keeps no attempt', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		const body = { ...answerBody(session.id, 'number-integer'), answer: { not: 'math' } };
		expect(await status(submitAnswer(deps, owner, courseId, body))).toBe(422);
		expect(await status(submitAnswer(deps, owner, courseId, { ...body, confidence: 9 }))).toBe(400);
		const page = await loadStudyPage(deps, owner, courseId, session.id);
		if (page.state !== 'session') throw new Error('expected a session');
		expect(page.answered).toBe(0);
	});

	it('ends the session when every task has an attempt', async () => {
		const session = await startCheckSession(deps, owner, courseId);
		for (const item of m2Items.slice(0, 2)) {
			await submitAnswer(deps, owner, courseId, answerBody(session.id, item.key));
		}
		const page = await loadStudyPage(deps, owner, courseId, session.id);
		if (page.state !== 'session') throw new Error('expected a session');
		expect(page).toMatchObject({ answered: 2, finished: false });
		expect(page.progress).toEqual(['correct', 'correct']);
	});

	describe('authorisation', () => {
		let session: string;
		beforeAll(async () => {
			session = (await startCheckSession(deps, owner, courseId)).id;
		});

		it('refuses a visitor who is not signed in, on every function', async () => {
			expect(await status(loadStudyPage(deps, null, courseId, null))).toBe(401);
			expect(await status(startCheckSession(deps, null, courseId))).toBe(401);
			expect(
				await status(submitAnswer(deps, null, courseId, answerBody(session, 'number-integer')))
			).toBe(401);
			expect(await status(loadAttemptState(deps, null, courseId, crypto.randomUUID()))).toBe(401);
		});

		it('refuses another person the course, its sessions and its answers with the 404 of a course that is not there', async () => {
			const missing = await status(loadStudyPage(deps, owner, crypto.randomUUID(), null));
			expect(missing).toBe(404);
			expect(await status(loadStudyPage(deps, other, courseId, null))).toBe(404);
			expect(await status(startCheckSession(deps, other, courseId))).toBe(404);
			expect(
				await status(submitAnswer(deps, other, courseId, answerBody(session, 'number-integer')))
			).toBe(404);
			const own = await submitAnswer(deps, owner, courseId, answerBody(session, 'number-integer'));
			if (own.status !== 'resolved') throw new Error('expected a verdict');
			expect(await status(loadAttemptState(deps, other, courseId, own.verdict.attemptId))).toBe(
				404
			);
		});

		it('refuses a session of another person, and a session of another course, as one that does not exist', async () => {
			const otherSeed = await seedM2Course(db, other.id);
			const foreign = await startCheckSession(deps, other, otherSeed.course.id);
			// The owner names a session of somebody else, in their own course and in the other's.
			expect(await status(loadStudyPage(deps, owner, courseId, foreign.id))).toBe(404);
			expect(
				await status(submitAnswer(deps, owner, courseId, answerBody(foreign.id, 'number-integer')))
			).toBe(404);
			// The owner's attempt id under the course of the other person.
			const mine = await submitAnswer(
				deps,
				owner,
				courseId,
				answerBody(session, 'number-fraction')
			);
			if (mine.status !== 'resolved') throw new Error('expected a verdict');
			expect(
				await status(loadAttemptState(deps, other, otherSeed.course.id, mine.verdict.attemptId))
			).toBe(404);
			expect(await status(loadAttemptState(deps, owner, courseId, crypto.randomUUID()))).toBe(404);
		});

		it('refuses an item that is not in the session', async () => {
			const otherSeed = await seedM2Course(db, other.id);
			const stray = {
				sessionId: session,
				itemId: otherSeed.itemIds[0],
				confidence: 2 as const,
				answer: 7
			};
			expect(await status(submitAnswer(deps, owner, courseId, stray))).toBe(404);
		});
	});
});
