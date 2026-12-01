import { listStudySessions, schema, type Db } from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startExamSession, startTodaySession } from './compose.ts';
import { parsePlan } from './plan.ts';
import { completeSession, loadStudyPage, type StudyDeps } from './service.ts';

// The composer wired into the study route: today's session cut into sessions of one mode that
// follow each other, and exam mode as a check session.

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'down')),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

describe('the composed day', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let owner: { id: string };
	let courseId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		[owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		courseId = (await seedM2Course(db, owner.id)).course.id;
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

	it('opens an introduction first for a learner with nothing due, and the practice after it', async () => {
		const first = await startTodaySession(deps, owner, courseId);
		expect(first.mode).toBe('introduce');
		const plan = parsePlan(first.plan);
		expect(plan.composed).toBe(true);
		expect(plan.rest.map((segment) => segment.mode)).toEqual(['practice']);

		// The study page dispatches on the mode of the session: this one has a screen of its own.
		const page = await loadStudyPage(deps, owner, courseId, first.id);
		expect(page).toMatchObject({ state: 'mode', mode: 'introduce', sessionId: first.id });
		if (page.state !== 'mode') throw new Error('expected a mode page');
		expect(page.skill?.id).toBe(plan.skillId);

		// Done with the introduction: the practice session of the same skill follows, once.
		const done = await completeSession(deps, owner, courseId, first.id);
		expect(done.next).not.toBeNull();
		expect((await completeSession(deps, owner, courseId, first.id)).next).toBe(done.next);
		const sessions = await listStudySessions(db, owner.id, courseId);
		expect(sessions.filter((session) => parsePlan(session.plan).parent === first.id)).toHaveLength(
			1
		);

		const practice = await loadStudyPage(deps, owner, courseId, done.next);
		expect(practice).toMatchObject({ state: 'session', mode: 'practice', finished: false });
		if (practice.state !== 'session') throw new Error('expected a session');
		expect(practice.practice?.skillName).toBeTruthy();
		expect(practice.total).toBeGreaterThanOrEqual(1);
	});

	it('does not end a session that has tasks by asking for its continuation', async () => {
		const sessions = await listStudySessions(db, owner.id, courseId);
		const practice = sessions.find((session) => session.mode === 'practice')!;
		await expect(completeSession(deps, owner, courseId, practice.id)).rejects.toMatchObject({
			status: 409
		});
	});

	it('draws exam mode as a check session over the tasks the course has', async () => {
		const exam = await startExamSession(deps, owner, courseId);
		expect(exam.mode).toBe('check');
		const ids = parsePlan(exam.plan).itemIds;
		expect(ids.length).toBeGreaterThanOrEqual(5);
		expect(new Set(ids).size).toBe(ids.length);
		const page = await loadStudyPage(deps, owner, courseId, exam.id);
		expect(page).toMatchObject({ state: 'session', mode: 'check' });
		if (page.state !== 'session') throw new Error('expected a session');
		expect(page.current?.hints).toBeNull();
	});

	it('has no start screen: without a session the study page is bare and starts nothing', async () => {
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const course = (await seedM2Course(db, learner.id)).course.id;
		const page = await loadStudyPage(deps, learner, course, null);
		expect(page).toMatchObject({ state: 'start', course: { id: course } });
		expect(Object.keys(page).sort()).toEqual(['course', 'state']);
		expect(await listStudySessions(db, learner.id, course)).toHaveLength(0);
	});
});
