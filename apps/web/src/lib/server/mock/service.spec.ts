import { isHttpError } from '@sveltejs/kit';
import {
	addCourseMember,
	createAttempt,
	createItem,
	findServerItem,
	schema,
	settleAttempt,
	type Db
} from '@teach/db';
import { m2Items, m2Skills, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawAnswer } from '../study/raw-answers.ts';
import {
	createExam,
	loadCalibration,
	loadMockExam,
	loadMockList,
	saveAnswer,
	selfAssess,
	startCalibrationExam,
	startSitting,
	submitSitting,
	type MockDeps
} from './service.ts';

/** A verifier that compares with the stored expectation, or fails the way a downed service does. */
function fakeVerifier(state: { down: boolean }): VerifierClient {
	return {
		check(spec, answer) {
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

const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);
const MINUTE = 60_000;
/** The tasks of the exam, with their points. */
const tasks = [
	{ key: 'number-integer', points: 4, right: true },
	{ key: 'choice-primes', points: 3, right: true },
	{ key: 'ordering-sizes', points: 2, right: false },
	{ key: 'gaps-determinant', points: 1, right: true }
] as const;

describe('the mock exam', () => {
	let database: TestDatabase;
	let db: Db;
	const verifier = { down: false };
	const clock = { at: T0 };
	let deps: MockDeps;
	let owner: { id: string };
	let learner: { id: string };
	let other: { id: string };
	let outsider: { id: string };
	let outsiderMember: { id: string };
	let courseId: string;
	let itemIds: string[];
	let examId: string;

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};
	const idOf = (key: string) => itemIds[m2Items.findIndex((item) => item.key === key)];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await newUser('Owner');
		learner = await newUser('Learner');
		other = await newUser('Other');
		outsider = await newUser('Outsider');
		outsiderMember = await newUser('Sitter');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		await addCourseMember(db, courseId, learner.id, 'learner');
		await addCourseMember(db, courseId, other.id, 'learner');
		await addCourseMember(db, courseId, outsiderMember.id, 'learner');
		deps = {
			db,
			check: { verifier: fakeVerifier(verifier) },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			now: () => new Date(clock.at)
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is built by an owner or editor only, from tasks of the course', async () => {
		const body = {
			title: 'Midterm 2025',
			durationMinutes: 60,
			parts: tasks.map((task) => ({ itemId: idOf(task.key), points: task.points }))
		};
		expect(await status(createExam(deps, learner, courseId, body))).toBe(403);
		expect(await status(createExam(deps, outsider, courseId, body))).toBe(404);
		expect(await status(createExam(deps, owner, courseId, { ...body, parts: [] }))).toBe(422);
		const exam = await createExam(deps, owner, courseId, body);
		examId = exam.id;
		expect(exam).toMatchObject({ status: 'ready', totalPoints: 10, durationMinutes: 60 });
	});

	it('refuses a visitor who is not signed in, on every function', async () => {
		const calls = [
			loadMockList(deps, null, courseId),
			loadMockExam(deps, null, courseId, examId),
			startSitting(deps, null, courseId, examId),
			saveAnswer(deps, null, courseId, examId, { partId: crypto.randomUUID(), answer: 1 }),
			submitSitting(deps, null, courseId, examId),
			selfAssess(deps, null, courseId, examId, { partId: crypto.randomUUID(), points: 1 }),
			createExam(deps, null, courseId, {}),
			startCalibrationExam(deps, null, courseId),
			loadCalibration(deps, null, courseId)
		];
		for (const call of calls) expect(await status(call)).toBe(401);
	});

	it('keeps its tasks out of every list and every other role', async () => {
		// The held-out copies are not items of the course.
		const owned = await loadMockList(deps, owner, courseId);
		expect(owned.candidates).toHaveLength(m2Items.length);
		expect(owned.exams).toHaveLength(1);
		const copies = (await db.select().from(schema.item)).filter((row) => row.heldout);
		expect(copies).toHaveLength(4);
		expect(copies.every((row) => row.status === 'retired' && row.source === 'exam')).toBe(true);

		expect(await status(loadMockList(deps, outsider, courseId))).toBe(404);
		expect(await status(loadMockExam(deps, outsider, courseId, examId))).toBe(404);
		expect(await status(startSitting(deps, outsider, courseId, examId))).toBe(404);

		// A learner who has not started sees the title and the rules, not a task.
		const list = JSON.stringify(await loadMockList(deps, learner, courseId));
		const page = JSON.stringify(await loadMockExam(deps, learner, courseId, examId));
		for (const entry of [list, page]) {
			for (const task of m2Items) expect(entry).not.toContain(task.promptMd);
		}
		expect((JSON.parse(list) as { candidates: unknown[] }).candidates).toEqual([]);
		// The people who build the course see the shape of the exam, still without its tasks.
		const overview = await loadMockExam(deps, owner, courseId, examId);
		expect(overview).toMatchObject({ state: 'start' });
		expect(JSON.stringify(overview)).not.toContain(m2Items[0].promptMd);
		// Someone else's answers to it are not an answer route for anyone else either.
		expect(
			await status(
				saveAnswer(deps, learner, courseId, examId, { partId: crypto.randomUUID(), answer: 1 })
			)
		).toBe(404);
	});

	it('is sat once, timed, saved continuously, graded per part, with the band stored beside the result', async () => {
		const first = await startSitting(deps, learner, courseId, examId);
		expect(first.deadlineAt.getTime()).toBe(T0 + 60 * MINUTE);
		// The band was predicted before the first task and is stored with the sitting.
		expect(first.predictedBand).toMatchObject({ schema_version: 1, calibrated: false });
		const band = first.predictedBand as unknown as { low: number; high: number; expected: number };
		expect(band.high).toBeGreaterThan(band.low);

		// Starting again changes nothing.
		clock.at = T0 + 5 * MINUTE;
		const again = await startSitting(deps, learner, courseId, examId);
		expect(again.id).toBe(first.id);
		expect(again.predictedBand).toEqual(first.predictedBand);

		const page = await loadMockExam(deps, learner, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		expect(page.parts.map((part) => part.points)).toEqual([4, 3, 2, 1]);
		expect(page.deadlineAt).toBe(T0 + 60 * MINUTE);
		// No key is in what a browser gets mid-sitting.
		const sent = JSON.stringify(page);
		for (const item of m2Items) expect(sent).not.toContain(item.referenceSolutionMd);
		expect(sent).not.toContain('checkerSpec');

		// Another learner cannot reach the sitting or its answers.
		expect(await loadMockExam(deps, other, courseId, examId)).toMatchObject({ state: 'start' });
		const body = (index: number, right: boolean) => ({
			partId: page.parts[index].id,
			answer: rawAnswer(tasks[index].key, right)
		});
		for (const [index, task] of tasks.entries()) {
			clock.at = T0 + (10 + index) * MINUTE;
			await saveAnswer(deps, learner, courseId, examId, body(index, task.right));
		}
		// Saving again replaces the answer; after a reload it is back.
		await saveAnswer(deps, learner, courseId, examId, body(0, false));
		await saveAnswer(deps, learner, courseId, examId, body(0, true));
		const resumed = await loadMockExam(deps, learner, courseId, examId);
		if (resumed.state !== 'sitting') throw new Error('expected a sitting');
		expect(resumed.parts[0].saved).toEqual(rawAnswer('number-integer', true));
		expect(resumed.parts[2].saved).toEqual(rawAnswer('ordering-sizes', false));

		// The person who built the course sees nothing of the sitting that is under way.
		expect(JSON.stringify(await loadMockExam(deps, owner, courseId, examId))).not.toContain(
			m2Items[0].promptMd
		);

		clock.at = T0 + 40 * MINUTE;
		await submitSitting(deps, learner, courseId, examId);
		expect(await status(saveAnswer(deps, learner, courseId, examId, body(0, true)))).toBe(409);

		const result = await loadMockExam(deps, learner, courseId, examId);
		if (result.state !== 'result') throw new Error('expected a result');
		// Per part under the original scheme: 4 + 3 + 0 + 1.
		expect(result.parts.map((part) => part.awarded)).toEqual([4, 3, 0, 1]);
		expect(result).toMatchObject({ awarded: 8, total: 10, percent: 80, open: 0, final: true });
		expect(result.parts.every((part) => part.source !== null)).toBe(true);
		expect(result.comparison?.position).toBe('above');

		const row = (await db.select().from(schema.mockSitting)).find(
			(entry) => entry.userId === learner.id
		)!;
		expect(row.pointsAwarded).toBe(8);
		expect(row.gradedAt).not.toBeNull();
		expect(row.submittedAt?.getTime()).toBe(T0 + 40 * MINUTE);
		expect(row.predictedBand).toEqual(first.predictedBand);
		const attempts = (await db.select().from(schema.attempt)).filter(
			(attempt) => attempt.studySessionId === row.studySessionId
		);
		expect(attempts).toHaveLength(4);
		expect(attempts.every((attempt) => attempt.mode === 'mock')).toBe(true);

		// Sat once: a second start only returns the same sitting, now over.
		expect((await startSitting(deps, learner, courseId, examId)).id).toBe(first.id);
	});

	it('ends at the time the server set, whatever the browser says, and waits for a checker that is down', async () => {
		clock.at = T0 + 100 * MINUTE;
		await startSitting(deps, other, courseId, examId);
		const page = await loadMockExam(deps, other, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		clock.at += 30 * MINUTE;
		await saveAnswer(deps, other, courseId, examId, {
			partId: page.parts[0].id,
			answer: rawAnswer('number-integer', true)
		});
		// The clock passes the end: nothing more is saved, and the sitting is over at the end time.
		verifier.down = true;
		clock.at += 31 * MINUTE;
		expect(
			await status(
				saveAnswer(deps, other, courseId, examId, {
					partId: page.parts[1].id,
					answer: rawAnswer('choice-primes', true)
				})
			)
		).toBe(409);
		const waiting = await loadMockExam(deps, other, courseId, examId);
		if (waiting.state !== 'result') throw new Error('expected a result');
		// The math part cannot be checked while the verifier is down: it stays open and nothing is final.
		expect(waiting.open).toBeGreaterThan(0);
		expect(waiting.final).toBe(false);
		expect(waiting.comparison).toBeNull();
		const pending = (await db.select().from(schema.mockSitting)).find(
			(entry) => entry.userId === other.id
		)!;
		expect(pending.submittedAt?.getTime()).toBe(T0 + 160 * MINUTE);
		expect(pending.gradedAt).toBeNull();

		verifier.down = false;
		const done = await loadMockExam(deps, other, courseId, examId);
		if (done.state !== 'result') throw new Error('expected a result');
		// One task was answered, the rest were left empty and count as wrong.
		expect(done).toMatchObject({ awarded: 4, open: 0, final: true });
		expect(done.parts.map((part) => part.awarded)).toEqual([4, 0, 0, 0]);
	});

	it('lets a person give their own points only where no checker decided', async () => {
		const result = await loadMockExam(deps, learner, courseId, examId);
		if (result.state !== 'result') throw new Error('expected a result');
		expect(result.parts.every((part) => !part.selfAssessable)).toBe(true);
		expect(
			await status(
				selfAssess(deps, learner, courseId, examId, { partId: result.parts[0].id, points: 1 })
			)
		).toBe(409);
	});

	it('lets a person give their own points for a part with a rubric, and grades the sitting then', async () => {
		const base = (await findServerItem(db, idOf('number-integer')))!;
		const rubric = await createItem(db, {
			templateId: base.templateId,
			variantKey: 'rubric-1',
			answerType: 'steps',
			promptMd: 'Prove that the sum of two even numbers is even.',
			checkerSpec: { schema_version: 1, primitive: 'rubric' },
			referenceSolutionMd: 'Write both as 2a and 2b; the sum is 2(a + b).',
			status: 'active'
		});
		const exam = await createExam(deps, owner, courseId, {
			title: 'Proof exam',
			durationMinutes: 30,
			parts: [
				{ itemId: idOf('choice-primes'), points: 4 },
				{ itemId: rubric.id, points: 6 }
			]
		});
		const overview = await loadMockExam(deps, owner, courseId, exam.id);
		if (overview.state !== 'start') throw new Error('expected the start');
		expect(overview.overview?.map((part) => part.grading)).toEqual(['checker', 'self']);

		clock.at = T0 + 400 * MINUTE;
		await startSitting(deps, outsiderMember, courseId, exam.id);
		await submitSitting(deps, outsiderMember, courseId, exam.id);
		const waiting = await loadMockExam(deps, outsiderMember, courseId, exam.id);
		if (waiting.state !== 'result') throw new Error('expected a result');
		// The rubric part waits for the person; the other one was left empty and counts as wrong.
		expect(waiting).toMatchObject({ open: 1, final: false, awarded: 0, comparison: null });
		expect(waiting.parts[1]).toMatchObject({ selfAssessable: true, awarded: null });
		expect(waiting.parts[0].selfAssessable).toBe(false);
		// Nobody else can give points for this sitting, and not more than the part is worth.
		expect(
			await status(
				selfAssess(deps, learner, courseId, exam.id, { partId: waiting.parts[1].id, points: 3 })
			)
		).toBe(404);
		expect(
			await status(
				selfAssess(deps, outsiderMember, courseId, exam.id, {
					partId: waiting.parts[1].id,
					points: 9
				})
			)
		).toBe(409);
		expect(
			await status(
				selfAssess(deps, outsiderMember, courseId, exam.id, {
					partId: waiting.parts[0].id,
					points: 1
				})
			)
		).toBe(409);

		await selfAssess(deps, outsiderMember, courseId, exam.id, {
			partId: waiting.parts[1].id,
			points: 4.5
		});
		const graded = await loadMockExam(deps, outsiderMember, courseId, exam.id);
		if (graded.state !== 'result') throw new Error('expected a result');
		expect(graded).toMatchObject({ awarded: 4.5, total: 10, percent: 45, open: 0, final: true });
		expect(graded.parts[1]).toMatchObject({ outcome: 'partial', source: 'self', awarded: 4.5 });
		expect(graded.comparison).not.toBeNull();
	});

	it('draws a calibration exam from the original exam tasks and reports deviating skills to the editors only', async () => {
		// Without original exam tasks there is nothing to sit.
		expect(await status(startCalibrationExam(deps, learner, courseId))).toBe(409);
		expect(await loadCalibration(deps, owner, courseId)).toMatchObject({ rows: [] });

		// An original task of an old exam, and generated variants of the same skill.
		const base = (await findServerItem(db, idOf('number-integer')))!;
		const make = (source: 'exam' | 'generated', variantKey: string) =>
			createItem(db, {
				templateId: base.templateId,
				variantKey,
				promptMd: base.promptMd,
				checkerSpec: base.key.checkerSpec,
				source,
				status: 'active'
			});
		const original = await make('exam', 'original-1');
		const variant = await make('generated', 'variant-1');
		const answered = async (itemId: string, userId: string, correct: boolean) => {
			const attempt = await createAttempt(db, {
				userId,
				courseId,
				itemId,
				mode: 'check',
				answer: { schema_version: 1, skipped: true },
				modality: 'math'
			});
			await settleAttempt(db, attempt.id, {
				source: 'key',
				outcome: correct ? 'correct' : 'incorrect',
				score: correct ? 1 : 0,
				engineVersion: 'test-1'
			});
		};
		for (let i = 0; i < 6; i += 1) {
			await answered(variant.id, learner.id, true);
			await answered(original.id, other.id, i < 2);
		}

		const report = await loadCalibration(deps, owner, courseId);
		expect(report.calibrationTasks).toBe(1);
		expect(report.rows).toHaveLength(1);
		expect(report.rows[0]).toMatchObject({
			name: m2Skills.arithmetic,
			variantAttempts: 6,
			examAttempts: 6,
			deviation: 'variants_easier'
		});
		expect(report.rows[0].gap).toBeCloseTo(66.7, 1);
		expect(await loadCalibration(deps, learner, courseId)).toMatchObject({
			canManage: false,
			rows: []
		});
		expect(await status(loadCalibration(deps, outsider, courseId))).toBe(404);

		// The calibration exam is a check session over the original exam tasks, never the held-out copies.
		const sessionId = await startCalibrationExam(deps, learner, courseId);
		const session = (await db.select().from(schema.studySession)).find(
			(row) => row.id === sessionId
		)!;
		expect(session.mode).toBe('check');
		expect(session.plan).toEqual({ schema_version: 1, itemIds: [original.id] });
	});
});
