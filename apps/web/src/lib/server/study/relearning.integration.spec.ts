import {
	findCourse,
	findStudySession,
	getGameState,
	schema,
	startStudySession,
	type Db
} from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { checkAttempt } from '@teach/verify/attempt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { advanceFrom } from './advance.ts';
import { parsePlan, planJson } from './plan.ts';
import { rawAnswer } from './raw-answers.ts';
import { loadStudyPage, submitAnswer, type StudyDeps } from './service.ts';

// The research review of the session package (S1, S4, S7) at the level of the services and the
// database: a failed check of a composed day is followed by relearning on its skill, the
// feedback says so, and the check session counts in the game layer without a summary.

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
	health: () => Promise.reject(new VerifierUnavailableError('network', 'down')),
	primitives: () => Promise.reject(new Error('unused'))
};

describe('relearning after a failed check (policy version 2)', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let owner: { id: string };
	let courseId: string;
	let itemIds: string[];
	const keyOf = (id: string) => m2Items[itemIds.indexOf(id)].key;
	const idOf = (key: string) => itemIds[m2Items.findIndex((item) => item.key === key)];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		[owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		// Migration 0021 makes version 2 the default of every course.
		expect((await findCourse(db, courseId))?.policyVersion).toBe(2);
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve()
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('follows the failed check with practice on its skill until an answer is correct', async () => {
		const failed = idOf('number-fraction');
		const skill = m2Items.find((item) => item.key === 'number-fraction')!.skill;
		const session = await startStudySession(db, {
			userId: owner.id,
			courseId,
			mode: 'check',
			plan: planJson({ itemIds: [failed], composed: true })
		});
		const wrong = await submitAnswer(deps, owner, courseId, {
			sessionId: session.id,
			itemId: failed,
			confidence: 3,
			answer: rawAnswer('number-fraction', false)
		});
		if (wrong.status !== 'resolved') throw new Error('expected a verdict');
		expect(wrong.verdict.outcome).toBe('incorrect');
		expect(wrong.verdict.next).toEqual({ kind: 'relearn' });

		// The check session is done: it ends, counts in the game layer, and relearning opens.
		const done = await loadStudyPage(deps, owner, courseId, session.id);
		if (done.state !== 'session') throw new Error('expected the session');
		expect(done.finished).toBe(true);
		expect(done.next).not.toBeNull();
		expect((await getGameState(db, owner.id))?.lastGoalDay).not.toBeNull();

		const relearn = (await findStudySession(db, done.next!))!;
		expect(relearn.mode).toBe('practice');
		expect(parsePlan(relearn.plan)).toMatchObject({
			relearning: true,
			avoid: [failed],
			target: 2,
			parent: session.id
		});
		const practice = await loadStudyPage(deps, owner, courseId, relearn.id);
		if (practice.state !== 'session' || !practice.current) throw new Error('expected a task');
		const served = practice.current.item.id;
		expect(served).not.toBe(failed);
		expect(m2Items[itemIds.indexOf(served)].skill).toBe(skill);

		// A correct answer ends relearning before its limit; the day has nothing after it.
		await submitAnswer(deps, owner, courseId, {
			sessionId: relearn.id,
			itemId: served,
			answer: rawAnswer(keyOf(served), true)
		});
		const after = await loadStudyPage(deps, owner, courseId, relearn.id);
		if (after.state !== 'session') throw new Error('expected the session');
		expect(after).toMatchObject({ finished: true, next: null, answered: 1 });
	});

	it('plans relearning for a check still pending and drops it when the check turns out correct', async () => {
		const checked = idOf('probability-die');
		const session = await startStudySession(db, {
			userId: owner.id,
			courseId,
			mode: 'check',
			plan: planJson({ itemIds: [checked], composed: true })
		});
		// The verifier is down: the check is queued and its verdict is pending.
		const down: StudyDeps = {
			...deps,
			check: {
				verifier: {
					...verifier,
					check: () => Promise.reject(new VerifierUnavailableError('network', 'down'))
				}
			}
		};
		const queued = await submitAnswer(down, owner, courseId, {
			sessionId: session.id,
			itemId: checked,
			confidence: 3,
			answer: rawAnswer('probability-die', true)
		});
		expect(queued).toMatchObject({ status: 'pending', next: { kind: 'relearn_if_wrong' } });

		const course = (await findCourse(db, courseId))!;
		const relearn = (await advanceFrom(db, course, (await findStudySession(db, session.id))!))!;
		expect(parsePlan(relearn.plan)).toMatchObject({
			relearning: true,
			avoid: [checked],
			checkSession: session.id
		});

		// The queued check comes back correct before the first relearning task is chosen.
		if (queued.status !== 'pending') throw new Error('expected a queued check');
		const outcome = await checkAttempt(db, deps.check, queued.attemptId);
		expect(outcome).toMatchObject({ kind: 'settled', attempt: { outcome: 'correct' } });
		const page = await loadStudyPage(deps, owner, courseId, relearn.id);
		if (page.state !== 'session') throw new Error('expected the session');
		expect(page).toMatchObject({ finished: true, answered: 0, current: null, next: null });
	});
});
