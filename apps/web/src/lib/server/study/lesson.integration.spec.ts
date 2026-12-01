import {
	addCourseMember,
	createCourse,
	createFlag,
	createItem,
	createItemTemplate,
	createSkill,
	findCourse,
	findStudySession,
	listSessionAttempts,
	listStudySessions,
	listXpEvents,
	schema,
	type Db
} from '@teach/db';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	advanceIntroduction,
	loadIntroducePage,
	startLessonIntroduction,
	submitIntroAnswer
} from '../diagnose/introduce.ts';
import { loadPath, nodeByKey } from '../path/load.ts';
import { loadSessionSummary } from '../summary/service.ts';
import { advanceFrom } from './advance.ts';
import { dueReview, startReviewDueSession } from './compose.ts';
import { mayPractiseSkill, mayStudyFreely, nextLessonRound, startNode } from './lesson.ts';
import { parsePlan } from './plan.ts';
import { completeSession, loadStudyPage, submitAnswer, type StudyDeps } from './service.ts';

// The one integration test of the lessons of the lesson path. A real database and the real session
// code; every task is a single choice, checked by a fake verifier against its expected option. A learner walks
// the first skill of a two-skill course: the introduction (on its own screen, its steps answered),
// practice 1 (with a mistake that comes back in a second round), practice 2 and the check. Then
// the chest is current, and opening it makes the next skill's introduction current. A locked node
// cannot be started, nor the introduction of a locked skill.

/** A verifier that compares the answer with the expected value of the spec. */
const verifier: VerifierClient = {
	check(spec, answer) {
		if (!spec) return Promise.reject(new VerifierUnavailableError('network', 'down'));
		const right =
			JSON.stringify((spec as { expected?: unknown }).expected) === JSON.stringify(answer);
		const result: CheckResult = {
			verdict: right ? 'correct' : 'incorrect',
			score: right ? 1 : 0,
			reason: null,
			message: null,
			details: {},
			primitive: spec.primitive,
			source: 'key',
			engine: 'fake-1',
			elapsed_ms: 1
		};
		return Promise.resolve(result);
	},
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

describe('the lessons of the lesson path', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: StudyDeps;
	let learner: { id: string; locale: string };
	let courseId: string;
	let first: string;
	let second: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const [owner, person] = await db
			.insert(schema.user)
			.values([
				{ name: 'Owner', email: 'lesson-owner@example.org' },
				{ name: 'Learner', email: 'lesson-learner@example.org' }
			])
			.returning();
		learner = { id: person.id, locale: 'en' };
		courseId = (await createCourse(db, { ownerId: owner.id, title: 'Fractions' })).id;
		await addCourseMember(db, courseId, learner.id, 'learner');
		const make = (slug: string, name: string) =>
			createSkill(db, { courseId, slug, name, status: 'approved' });
		const a = await make('a-read', 'Read fractions');
		const b = await make('b-add', 'Add fractions');
		first = a.id;
		second = b.id;
		await db.insert(schema.skillEdge).values({
			courseId,
			fromSkillId: a.id,
			toSkillId: b.id,
			type: 'requires',
			status: 'approved'
		});
		// Per skill: three practice items and two check items, each answered right with "yes".
		for (const skill of [a, b]) {
			for (const purpose of ['practice', 'check'] as const) {
				const template = await createItemTemplate(db, {
					courseId,
					answerType: 'choice',
					purpose,
					promptTemplateMd: `${purpose} of ${skill.name}`,
					skills: [{ skillId: skill.id, role: 'primary' }]
				});
				for (let n = 1; n <= (purpose === 'practice' ? 3 : 2); n++) {
					await createItem(db, {
						templateId: template.id,
						variantKey: `v${n}`,
						promptMd: `${purpose} ${n} of ${skill.name}`,
						checkerSpec: { schema_version: 1, primitive: 'choice', expected: 'yes' },
						choices: {
							schema_version: 1,
							multiple: false,
							options: [
								{ id: 'yes', text_md: 'Yes' },
								{ id: 'no', text_md: 'No' }
							]
						},
						status: 'active'
					});
				}
			}
		}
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

	/**
	 * Answers every task of a session, wrongly the ones at the positions in `wrong` (1-based), and
	 * returns what follows it: the next session, or null.
	 */
	async function play(sessionId: string, wrong: number[] = []): Promise<string | null> {
		for (let turn = 0; turn < 20; turn++) {
			const page = await loadStudyPage(deps, learner, courseId, sessionId);
			if (page.state !== 'session') throw new Error(`expected a session, got ${page.state}`);
			if (page.finished) return page.next;
			const task = page.current!;
			const result = await submitAnswer(deps, learner, courseId, {
				sessionId,
				itemId: task.item.id,
				answer: [wrong.includes(task.position) ? 'no' : 'yes'],
				...(page.mode === 'check' ? { confidence: 3 as const } : {})
			});
			expect(result.status).toBe('resolved');
		}
		throw new Error('the session did not end');
	}

	/**
	 * Answers every task of a session, wrongly the ones at the positions in `wrong`, without opening
	 * the page once more after the last: nothing has moved on to what follows yet.
	 */
	async function answerAll(sessionId: string, wrong: number[] = []): Promise<void> {
		for (let turn = 0; turn < 20; turn++) {
			const page = await loadStudyPage(deps, learner, courseId, sessionId);
			if (page.state !== 'session' || page.finished) throw new Error('expected an open task');
			const task = page.current!;
			await submitAnswer(deps, learner, courseId, {
				sessionId,
				itemId: task.item.id,
				answer: [wrong.includes(task.position) ? 'no' : 'yes'],
				...(page.mode === 'check' ? { confidence: 3 as const } : {})
			});
			if (page.answered + 1 >= page.total) return;
		}
		throw new Error('the session did not end');
	}

	const key = (skillId: string, step: string) => `skill:${skillId}:${step}`;
	const current = async () => (await loadPath(db, learner.id, courseId)).current;

	/** The HTTP status a call fails with, the location of a redirect, or 0 when it succeeds. */
	async function outcome(call: Promise<unknown>): Promise<number | string> {
		try {
			await call;
		} catch (caught) {
			if (isHttpError(caught)) return caught.status;
			if (isRedirect(caught)) return caught.location;
			throw caught;
		}
		return 0;
	}

	it('refuses a locked node', async () => {
		expect(await current()).toBe(key(first, 'intro'));
		expect(await startNode(deps, learner, courseId, key(first, 'check'))).toEqual({
			kind: 'refused',
			refusal: { status: 403, reason: 'locked' }
		});
		expect(await startNode(deps, learner, courseId, 'skill:nope:intro')).toMatchObject({
			kind: 'refused',
			refusal: { status: 404 }
		});
		// Nor can the skill be practised on its own before its check on the path is passed.
		expect(await mayPractiseSkill(db, learner, courseId, first)).toBe(false);
		// Nor can the next skill be introduced on the introduction page: the path holds it locked.
		expect(await outcome(loadIntroducePage(deps, learner, courseId, second, null))).toBe(403);
		expect(await outcome(startLessonIntroduction(deps, learner, courseId, second))).toBe(403);
	});

	it('passes the lessons of the first skill, brings a mistake back, and opens the chest', async () => {
		// Introduction: the introduction of the skill on its own screen, as the lesson of its node.
		const intro = await startNode(deps, learner, courseId, key(first, 'intro'));
		if (intro.kind !== 'introduction') throw new Error('expected an introduction');
		const sessionId = intro.session.id;
		expect(intro.session.mode).toBe('introduce');
		expect(parsePlan(intro.session.plan).lesson).toEqual({
			nodeKey: key(first, 'intro'),
			kind: 'intro',
			round: 1,
			replay: false
		});
		// Starting it again, there or on the introduction page, returns to it.
		const reopened = await startNode(deps, learner, courseId, key(first, 'intro'));
		expect(reopened.kind === 'introduction' && reopened.session.id).toBe(sessionId);
		expect((await startLessonIntroduction(deps, learner, courseId, first)).id).toBe(sessionId);
		// The study route sends it to its screen, and cannot end it before its steps are done.
		expect(await outcome(loadStudyPage(deps, learner, courseId, sessionId))).toBe(
			`/courses/${courseId}/introduce?session=${sessionId}`
		);
		expect(await outcome(completeSession(deps, learner, courseId, sessionId))).toBe(409);
		let screen = await loadIntroducePage(deps, learner, courseId, first, null);
		let end: { done: boolean; next: string | null } = { done: false, next: null };
		for (let guard = 0; screen.state === 'step' && guard < 10; guard++) {
			expect(screen.sessionId).toBe(sessionId);
			if (screen.step.kind !== 'example') {
				await submitIntroAnswer(deps, learner, courseId, {
					sessionId,
					itemId: screen.step.task.item.id,
					answer: ['yes'],
					confidence: 3
				});
			}
			// Not passed before the last step.
			expect(await current()).toBe(key(first, 'intro'));
			end = await advanceIntroduction(deps, learner, courseId, sessionId);
			if (end.done) break;
			screen = await loadIntroducePage(deps, learner, courseId, null, sessionId);
		}
		// Finished: the node is passed, and the learner goes on to the summary, then the path.
		expect(end).toEqual({
			done: true,
			next: `/courses/${courseId}/study/summary?session=${sessionId}`
		});
		expect(await current()).toBe(key(first, 'practice-1'));
		expect(await outcome(loadIntroducePage(deps, learner, courseId, null, sessionId))).toBe(
			end.next
		);
		expect(await loadSessionSummary(db, learner, courseId, sessionId)).toMatchObject({
			state: 'done',
			lesson: { nodeLabel: 'Read fractions', kind: 'intro', outcome: 'passed' },
			returnTo: 'course'
		});

		// Practice 1: five tasks, the second answered wrong comes back alone in round 2.
		const practice = await startNode(deps, learner, courseId, key(first, 'practice-1'));
		if (practice.kind !== 'session') throw new Error('expected a session');
		const planned = parsePlan(practice.session.plan).itemIds;
		expect(planned).toHaveLength(5);
		const retry = await play(practice.session.id, [2]);
		expect(retry).not.toBeNull();
		const second_round = await findStudySession(db, retry!);
		expect(second_round?.mode).toBe('practice');
		expect(parsePlan(second_round!.plan)).toMatchObject({
			itemIds: [planned[1]],
			lesson: { nodeKey: key(first, 'practice-1'), round: 2 },
			parent: practice.session.id
		});
		const page = await loadStudyPage(deps, learner, courseId, retry);
		expect(page).toMatchObject({ state: 'session', lesson: { round: 2 }, total: 1 });
		// Not passed while a task is still wrong.
		expect(await current()).toBe(key(first, 'practice-1'));
		expect(await play(retry!)).toBeNull();
		expect(await current()).toBe(key(first, 'practice-2'));

		const summary = await loadSessionSummary(db, learner, courseId, retry);
		expect(summary).toMatchObject({
			state: 'done',
			lesson: { nodeLabel: 'Read fractions', kind: 'practice', outcome: 'passed' },
			returnTo: 'course'
		});

		// Practice 2, then the check in check mode.
		const practice2 = await startNode(deps, learner, courseId, key(first, 'practice-2'));
		if (practice2.kind !== 'session') throw new Error('expected a session');
		expect(await play(practice2.session.id)).toBeNull();
		const check = await startNode(deps, learner, courseId, key(first, 'check'));
		if (check.kind !== 'session') throw new Error('expected a session');
		expect(check.session.mode).toBe('check');
		expect(parsePlan(check.session.plan).itemIds).toHaveLength(4);
		expect(await play(check.session.id)).toBeNull();

		// The chest follows the check of the middle skill; opening it moves on to the next skill.
		const path = await loadPath(db, learner.id, courseId);
		const chest = `unit:${path.units[0].id}:chest`;
		expect(path.current).toBe(chest);
		expect(await startNode(deps, learner, courseId, chest)).toEqual({
			kind: 'chest',
			nodeKey: chest
		});
		expect(await current()).toBe(key(second, 'intro'));
		const chestXp = (await listXpEvents(db, learner.id)).filter((event) => event.kind === 'chest');
		expect(chestXp).toHaveLength(1);
		expect(chestXp[0].xp).toBeGreaterThan(0);

		// A done node can be played again; it records nothing.
		const again = await startNode(deps, learner, courseId, key(first, 'practice-1'));
		if (again.kind !== 'session') throw new Error('expected a session');
		expect(parsePlan(again.session.plan).lesson).toMatchObject({ replay: true });
		expect(nodeByKey(await loadPath(db, learner.id, courseId), chest)?.state).toBe('done');
	});

	it('lets a learner practise a skill alone once its check is passed, and the builders always', async () => {
		expect(await mayPractiseSkill(db, learner, courseId, first)).toBe(true);
		expect(await mayPractiseSkill(db, learner, courseId, second)).toBe(false);
		expect(await mayStudyFreely(db, learner, courseId)).toBe(false);
		const [editor] = await db
			.insert(schema.user)
			.values({ name: 'Editor', email: 'lesson-editor@example.org' })
			.returning();
		await addCourseMember(db, courseId, editor.id, 'editor');
		expect(await mayStudyFreely(db, editor, courseId)).toBe(true);
		expect(await mayPractiseSkill(db, editor, courseId, second)).toBe(true);
	});

	it('serves on the practice hub what it counts as due, and leads back to the hub', async () => {
		const now = Date.now();
		// Right after the check nothing is due: the hub counts none and its session does not start.
		expect((await dueReview(db, learner, courseId, now)).itemIds).toEqual([]);
		expect(await startReviewDueSession(deps, learner, courseId, now)).toBeNull();
		// A year on, the checked skill is due: the session serves exactly the tasks counted.
		const later = now + 365 * 86_400_000;
		const due = await dueReview(db, learner, courseId, later);
		expect(due.itemIds.length).toBeGreaterThan(0);
		const session = await startReviewDueSession(deps, learner, courseId, later);
		expect(parsePlan(session!.plan)).toMatchObject({ itemIds: due.itemIds, hub: true });
		expect(await play(session!.id)).toBeNull();
		const summary = await loadSessionSummary(db, learner, courseId, session!.id);
		expect(summary).toMatchObject({ state: 'done', returnTo: 'practice' });
	});

	it('lets a task the learner flagged drop out of the next rounds', async () => {
		const replay = await startNode(deps, learner, courseId, key(first, 'practice-2'));
		if (replay.kind !== 'session') throw new Error('expected a session');
		await answerAll(replay.session.id, [1, 2]);
		const wrong = (await listSessionAttempts(db, replay.session.id))
			.filter((attempt) => attempt.outcome === 'incorrect')
			.map((attempt) => attempt.itemId);
		expect(wrong).toHaveLength(2);
		// The learner holds the first faulty; only the second comes back.
		await createFlag(db, { courseId, itemId: wrong[0], userId: learner.id, kind: 'wrong_answer' });
		const next = await play(replay.session.id);
		expect(parsePlan((await findStudySession(db, next!))!.plan).itemIds).toEqual([wrong[1]]);
		// Flagged as well, it does not hold the lesson: the round after it passes.
		await answerAll(next!, [1]);
		await createFlag(db, { courseId, itemId: wrong[1], userId: learner.id, kind: 'wrong_answer' });
		expect(await play(next!)).toBeNull();
	});

	it('starts one next round when a round is finished twice at once', async () => {
		const replay = await startNode(deps, learner, courseId, key(first, 'practice-1'));
		if (replay.kind !== 'session') throw new Error('expected a session');
		// Every task wrong: some that the learner did not flag come back.
		await answerAll(replay.session.id, [1, 2, 3, 4, 5]);
		const finished = (await findStudySession(db, replay.session.id))!;
		const plan = parsePlan(finished.plan);
		// A double submit, or a second tab: both decide on the next round before either started it.
		const [one, two] = await Promise.all([
			nextLessonRound(db, finished, plan, plan.lesson!),
			nextLessonRound(db, finished, plan, plan.lesson!)
		]);
		expect(parsePlan(one!.plan).lesson).toMatchObject({ round: 2 });
		const course = (await findCourse(db, courseId))!;
		expect((await advanceFrom(db, course, finished))?.id).toBe(one?.id);
		expect(one).not.toBeNull();
		expect(two?.id).toBe(one?.id);
		const followers = (await listStudySessions(db, learner.id, courseId)).filter(
			(other) => parsePlan(other.plan).parent === replay.session.id
		);
		expect(followers).toHaveLength(1);
	});
});
