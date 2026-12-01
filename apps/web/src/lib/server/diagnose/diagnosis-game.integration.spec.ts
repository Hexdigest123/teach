import { listSkills, schema, type Db } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recomputeHandler } from '../../../../../worker/src/handlers/recompute.ts';
import { rawAnswer } from '../study/raw-answers.ts';
import { loadDiagnosePage, startDiagnosis, submitProbe, type DiagnoseDeps } from './service.ts';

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
	health: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

/** What the game tables and the skill states hold of one learner, without ids and write times. */
async function snapshot(db: Db, userId: string) {
	const mine = <T extends { userId: string }>(rows: T[]) =>
		rows.filter((row) => row.userId === userId);
	const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
	const events = mine(await db.select().from(schema.xpEvent)).sort(
		(a, b) => byText(a.sourceKey, b.sourceKey) || byText(a.kind, b.kind)
	);
	const [state] = mine(await db.select().from(schema.gameState));
	const skills = mine(await db.select().from(schema.skillState)).sort((a, b) =>
		byText(a.skillId, b.skillId)
	);
	return {
		events: events.map((e) => ({
			kind: e.kind,
			xp: e.xp,
			localDay: e.localDay,
			sourceKey: e.sourceKey,
			attemptId: e.attemptId,
			courseId: e.courseId
		})),
		state: state && {
			xpTotal: state.xpTotal,
			xpWeek: state.xpWeek,
			streakDays: state.streakDays,
			streakBest: state.streakBest,
			lastGoalDay: state.lastGoalDay
		},
		skills: skills.map((s) => ({ skillId: s.skillId, status: s.status, counters: s.counters }))
	};
}

// The glue of M2 to M10 in one run: a learner finishes the placement, the game tables hold its
// XP, and the recompute job rebuilds the skill states and the game tables to the same rows.
describe('a finished diagnosis in the game tables and the recompute job', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: DiagnoseDeps;
	let learner: { id: string };
	let courseId: string;
	let itemIds: string[];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		[learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const seeded = await seedM2Course(db, learner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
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

	it('awards the XP of the placement, and a rebuild from the log gives the same rows', async () => {
		const session = await startDiagnosis(deps, learner, courseId);
		let page = await loadDiagnosePage(deps, learner, courseId);
		for (let guard = 0; page.state === 'probe' && guard < 10; guard += 1) {
			const item = m2Items[itemIds.indexOf(page.current.item.id)];
			// Tasks that the worker checks (code) or that are free (sets) are skipped, as a person may.
			const skipped = item.skill === 'python' || item.skill === 'sets';
			await submitProbe(deps, learner, courseId, {
				sessionId: session.id,
				itemId: page.current.item.id,
				...(skipped
					? { confidence: 1 as const, skipped: true }
					: { confidence: 4 as const, answer: rawAnswer(item.key, true) })
			});
			page = await loadDiagnosePage(deps, learner, courseId);
		}
		// The diagnosis is over; policy version 2 shows the answers with solutions before the result.
		expect(page.state).toBe('review');

		// The XP is in the game tables, from the milestone of the placement.
		const live = await snapshot(db, learner.id);
		const milestone = live.events.find((event) => event.kind === 'diagnosis');
		expect(milestone).toMatchObject({ sourceKey: `diagnosis:${courseId}`, attemptId: null });
		expect(milestone!.xp).toBeGreaterThan(0);
		expect(live.state.xpTotal).toBe(live.events.reduce((sum, event) => sum + event.xp, 0));
		expect(live.state.streakDays).toBe(1);
		expect(live.skills.length).toBeGreaterThan(0);

		// Wipe both derived tables, then let the recompute job of the worker rebuild them.
		await db.delete(schema.xpEvent);
		await db.delete(schema.gameState);
		await db.delete(schema.skillState);
		expect((await snapshot(db, learner.id)).events).toEqual([]);

		const context = {
			db,
			input: { courseId, mode: 'rebuild' as const, reason: 'manual' as const },
			attempt: 1,
			progress: () => Promise.resolve(),
			commit: () => Promise.resolve(true)
		};
		await recomputeHandler(context as unknown as Parameters<typeof recomputeHandler>[0]);
		expect(await snapshot(db, learner.id)).toEqual(live);

		// Running it again changes nothing, and neither does counting the session once more.
		await recomputeHandler(context as unknown as Parameters<typeof recomputeHandler>[0]);
		expect(await snapshot(db, learner.id)).toEqual(live);
		expect((await listSkills(db, courseId)).length).toBeGreaterThan(0);
	}, 120_000);
});
