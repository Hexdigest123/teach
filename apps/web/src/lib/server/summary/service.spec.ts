import { isHttpError } from '@sveltejs/kit';
import { localDay } from '@teach/core';
import {
	endStudySession,
	getGameState,
	listSkillStates,
	listXpEvents,
	rebuildGame,
	schema,
	setGameMode,
	type Db
} from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawAnswer } from '../study/raw-answers.ts';
import { startCheckSession, submitAnswer, type StudyDeps } from '../study/service.ts';
import { loadSessionSummary } from './service.ts';

/** A verifier that compares with the stored expectation. */
const verifier: VerifierClient = {
	check(spec, answer) {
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

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

/**
 * The integration test of the session summary: a session is answered and finished in the real
 * database, the summary is loaded, and what it says (XP, what moved, when skills return) is
 * compared with the game tables and the skill states, and with the game tables rebuilt from the
 * log.
 */
describe('the session summary', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let owner: { id: string };
	let other: { id: string };
	let courseId: string;
	let sessionId: string;
	const keys = m2Items.slice(0, 8).map((item) => item.key);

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
		other = await newUser('Other');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		};
		const session = await startCheckSession(deps, owner, courseId);
		sessionId = session.id;
		const itemIds = seeded.itemIds;
		for (const [index, key] of keys.entries()) {
			const position = m2Items.findIndex((item) => item.key === key);
			const result = await submitAnswer(deps, owner, courseId, {
				sessionId,
				itemId: itemIds[position],
				confidence: 3,
				// Two wrong answers among the right ones.
				answer: rawAnswer(key, index % 4 !== 3)
			});
			expect(result.status).toBe('resolved');
		}
	}, 120_000);

	afterAll(async () => {
		await database.drop();
	});

	it('has no summary while the session is open', async () => {
		const summary = await loadSessionSummary(db, owner, courseId, sessionId);
		expect(summary).toEqual({ state: 'open', courseId, sessionId });
		// The XP of an answer is counted when its verdict is shown; nothing of the session as a whole
		// (the goal, the quests, the streak) is counted before it ends.
		const counted = await listXpEvents(db, owner.id);
		expect(counted.every((event) => event.attemptId !== null)).toBe(true);
	});

	it('says what the XP consisted of, what moved and when skills return, as the tables say', async () => {
		await endStudySession(db, sessionId, { finished: true });
		const summary = await loadSessionSummary(db, owner, courseId, sessionId);
		if (summary.state !== 'done' || summary.game === null) throw new Error('expected a summary');

		// XP: the earned count is the sum of the session's credits, and the total is the state's.
		const attempts = await db.query.attempt.findMany({
			where: (t, { eq }) => eq(t.studySessionId, sessionId)
		});
		const attemptIds = new Set(attempts.map((a) => a.id));
		const events = (await listXpEvents(db, owner.id)).filter(
			(e) => e.attemptId !== null && attemptIds.has(e.attemptId)
		);
		expect(events.length).toBeGreaterThan(0);
		const earned = events.reduce((sum, e) => sum + e.xp, 0);
		const quests = summary.game.quests.reduce((sum, q) => sum + q.xp, 0);
		expect(summary.game.xp.earned).toBe(earned + quests);
		expect(summary.game.xp.parts.reduce((sum, p) => sum + p.xp, 0)).toBe(summary.game.xp.earned);
		const state = await getGameState(db, owner.id);
		expect(summary.game.xp.total).toBe(state!.xpTotal);
		expect(summary.game.streak).toMatchObject({ days: 1, ticked: true, milestone: null });
		expect(summary.game.goal.fresh).toBe(true);
		expect(summary.taskCount).toBe(keys.length);
		expect(summary.mode).toBe('full');

		// What moved: the status after is the status the stored skill states say now.
		const states = new Map(
			(await listSkillStates(db, owner.id, courseId)).map((s) => [s.skillId, s])
		);
		expect(summary.moved.length).toBeGreaterThan(0);
		for (const moved of summary.moved) {
			expect(moved.from).not.toBe(moved.to);
			expect(moved.name).not.toBe('');
			expect(states.get(moved.skillId)?.status).toBe(moved.to);
		}

		// What comes back when: the days and counts are those of the stored due dates.
		const wanted = new Map<string, number>();
		for (const s of states.values()) {
			if (s.dueAt === null || s.status === 'unseen' || s.status === 'learning') continue;
			const day = localDay(s.dueAt, 'UTC');
			wanted.set(day, (wanted.get(day) ?? 0) + 1);
		}
		const today = localDay(new Date(), 'UTC');
		const clamped = new Map<string, number>();
		for (const [day, count] of wanted) {
			const key = day < today ? today : day;
			clamped.set(key, (clamped.get(key) ?? 0) + count);
		}
		const expected = [...clamped.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 3);
		expect(summary.returns.map((r) => [r.date, r.count])).toEqual(expected);
		expect(summary.returns.every((r) => r.days >= 0)).toBe(true);
	});

	it('counts a session once: loading it again changes nothing', async () => {
		const first = await loadSessionSummary(db, owner, courseId, sessionId);
		const events = await listXpEvents(db, owner.id);
		const again = await loadSessionSummary(db, owner, courseId, sessionId);
		expect(again).toEqual(first);
		expect(await listXpEvents(db, owner.id)).toEqual(events);
	});

	it('matches the game tables rebuilt from the log', async () => {
		const summary = await loadSessionSummary(db, owner, courseId, sessionId);
		if (summary.state !== 'done' || summary.game === null) throw new Error('expected a summary');
		const snapshot = async () => ({
			events: (await listXpEvents(db, owner.id))
				.map((e) => `${e.kind}|${e.sourceKey}|${e.xp}|${e.localDay}`)
				.sort(),
			state: await getGameState(db, owner.id)
		});
		const incremental = await snapshot();
		const [row] = await db.query.studySession.findMany({
			where: (t, { eq }) => eq(t.id, sessionId)
		});
		const day = localDay(row.finishedAt!, 'UTC');
		await rebuildGame(db, owner.id, {
			facts: { due: new Set([day]), introducible: new Set([day]) },
			statusChanges: summary.moved
				.filter((m) => m.to === 'mastered')
				.map((m) => ({
					courseId,
					skillId: m.skillId,
					status: 'mastered' as const,
					at: row.finishedAt!
				}))
		});
		const rebuilt = await snapshot();
		expect(rebuilt.events).toEqual(incremental.events);
		expect(rebuilt.state).toMatchObject({
			xpTotal: incremental.state!.xpTotal,
			streakDays: incremental.state!.streakDays,
			streakBest: incremental.state!.streakBest,
			lastGoalDay: incremental.state!.lastGoalDay
		});
		expect(summary.game.xp.total).toBe(rebuilt.state!.xpTotal);
	});

	it('shows nothing of the game layer with the game elements off, and still counts it', async () => {
		await setGameMode(db, owner.id, 'off');
		const summary = await loadSessionSummary(db, owner, courseId, sessionId);
		if (summary.state !== 'done') throw new Error('expected a summary');
		expect(summary.mode).toBe('off');
		expect(summary.game).toBeNull();
		// What carries evidence stays.
		expect(summary.moved.length).toBeGreaterThan(0);
		expect(summary.returns.length).toBeGreaterThan(0);
		expect(summary.minutes).toBeGreaterThanOrEqual(1);
		expect(JSON.stringify(summary)).not.toMatch(/xp|streak|quest|badge/i);
		expect((await listXpEvents(db, owner.id)).length).toBeGreaterThan(0);
		await setGameMode(db, owner.id, 'full');
	});

	it('is only for the person whose session it is', async () => {
		expect(await status(loadSessionSummary(db, null, courseId, sessionId))).toBe(401);
		expect(await status(loadSessionSummary(db, other, courseId, sessionId))).toBe(404);
		expect(await status(loadSessionSummary(db, owner, courseId, null))).toBe(404);
		expect(await status(loadSessionSummary(db, owner, courseId, 'not-a-session'))).toBe(404);
		expect(
			await status(loadSessionSummary(db, owner, '00000000-0000-4000-8000-000000000000', sessionId))
		).toBe(404);
	});
});
