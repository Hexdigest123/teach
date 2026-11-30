import { isHttpError } from '@sveltejs/kit';
import {
	addCourseMember,
	addVerdict,
	listSessionAttempts,
	listVerdicts,
	schema,
	type Db
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { seedProofCourse } from '@teach/proofs/tasks';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	createExam,
	loadMockExam,
	saveAnswer,
	selfAssess,
	startSitting,
	submitSitting,
	type MockDeps
} from './service.ts';

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
	health: () => Promise.reject(new Error('unused')),
	primitives: () => Promise.reject(new Error('unused'))
};

const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);
const PROOF =
	'Let a = 2m and b = 2n be two even numbers. Then a + b = 2m + 2n = 2(m + n), which is twice a whole number, so the sum is even.';

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

// The mock exam with a proof part: the AI assessment of the proof screens decides when it is
// available and its assessors agree; otherwise the learner's own points do.
describe('a mock exam with a proof part', () => {
	let database: TestDatabase;
	let db: Db;
	let queued: string[];
	let withAi: MockDeps;
	let withoutAi: MockDeps;
	let owner: { id: string };
	let learner: { id: string };
	let alone: { id: string };
	let third: { id: string };
	let courseId: string;
	let examId: string;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const user = async (name: string) =>
			(
				await db
					.insert(schema.user)
					.values({ name, email: `${name.toLowerCase()}@example.org` })
					.returning()
			)[0];
		owner = await user('Owner');
		learner = await user('Learner');
		alone = await user('Alone');
		third = await user('Third');
		const seeded = await seedProofCourse(db, owner.id);
		courseId = seeded.course.id;
		await addCourseMember(db, courseId, learner.id, 'learner');
		await addCourseMember(db, courseId, alone.id, 'learner');
		await addCourseMember(db, courseId, third.id, 'learner');
		queued = [];
		const base = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			now: () => new Date(T0)
		};
		withAi = {
			...base,
			enqueueAssessments: ({ attemptId }) => {
				queued.push(attemptId);
				return Promise.resolve();
			}
		};
		withoutAi = base;
		const exam = await createExam(withAi, owner, courseId, {
			title: 'Proof exam',
			durationMinutes: 30,
			parts: [{ itemId: seeded.proofItemId, points: 4 }]
		});
		examId = exam.id;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('is a self-graded part', async () => {
		const overview = await loadMockExam(withAi, owner, courseId, examId);
		if (overview.state !== 'start') throw new Error('expected the start');
		expect(overview.overview?.map((part) => part.grading)).toEqual(['self']);
	});

	it('queues the assessments of the proof, once, and grades the part by them when they agree', async () => {
		await startSitting(withAi, learner, courseId, examId);
		const page = await loadMockExam(withAi, learner, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		await saveAnswer(withAi, learner, courseId, examId, {
			partId: page.parts[0].id,
			answer: PROOF
		});
		await submitSitting(withAi, learner, courseId, examId);
		await loadMockExam(withAi, learner, courseId, examId);
		expect(queued).toHaveLength(1);

		const [attempt] = await listSessionAttempts(db, (await sittingSession(learner.id)) as string);
		expect(attempt).toMatchObject({ mode: 'mock', outcome: 'pending', modality: 'text' });
		expect(queued[0]).toBe(attempt.id);

		// Looking again queues nothing more.
		await loadMockExam(withAi, learner, courseId, examId);
		expect(queued).toHaveLength(1);

		// Until the assessors have spoken the part waits, and the learner may give their own points.
		const waiting = await loadMockExam(withAi, learner, courseId, examId);
		if (waiting.state !== 'result') throw new Error('expected a result');
		expect(waiting.parts[0]).toMatchObject({ outcome: 'pending', selfAssessable: true });

		// The assessors agree on a full score: the AI assessment decides, and points cannot override it.
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'ai',
			outcome: 'correct',
			score: 1,
			detail: { schema_version: 1, reason: 'agreed', agreed: true, points: 4, total_points: 4 },
			engineVersion: 'proofs-1'
		});
		const graded = await loadMockExam(withAi, learner, courseId, examId);
		if (graded.state !== 'result') throw new Error('expected a result');
		expect(graded.parts[0]).toMatchObject({
			outcome: 'correct',
			source: 'ai',
			awarded: 4,
			selfAssessable: false
		});
		expect(graded).toMatchObject({ final: true, awarded: 4 });
		expect(
			await status(
				selfAssess(withAi, learner, courseId, examId, { partId: graded.parts[0].id, points: 0 })
			)
		).toBe(409);
		expect((await listVerdicts(db, attempt.id)).map((verdict) => verdict.source)).toEqual(['ai']);
	});

	it('keeps the self-assessment of the learner when no assessment is available', async () => {
		await startSitting(withoutAi, alone, courseId, examId);
		const page = await loadMockExam(withoutAi, alone, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		await saveAnswer(withoutAi, alone, courseId, examId, {
			partId: page.parts[0].id,
			answer: PROOF
		});
		await submitSitting(withoutAi, alone, courseId, examId);
		const waiting = await loadMockExam(withoutAi, alone, courseId, examId);
		if (waiting.state !== 'result') throw new Error('expected a result');
		expect(await listSessionAttempts(db, (await sittingSession(alone.id)) as string)).toEqual([]);
		expect(waiting.parts[0]).toMatchObject({ outcome: 'pending', selfAssessable: true });
		await selfAssess(withoutAi, alone, courseId, examId, {
			partId: waiting.parts[0].id,
			points: 2
		});
		const graded = await loadMockExam(withoutAi, alone, courseId, examId);
		if (graded.state !== 'result') throw new Error('expected a result');
		expect(graded.parts[0]).toMatchObject({ outcome: 'partial', source: 'self', awarded: 2 });
	});

	it('falls back to the learner when the assessors disagree', async () => {
		await startSitting(withAi, third, courseId, examId);
		const page = await loadMockExam(withAi, third, courseId, examId);
		if (page.state !== 'sitting') throw new Error('expected a sitting');
		await saveAnswer(withAi, third, courseId, examId, { partId: page.parts[0].id, answer: PROOF });
		await submitSitting(withAi, third, courseId, examId);
		await loadMockExam(withAi, third, courseId, examId);
		const [attempt] = await listSessionAttempts(db, (await sittingSession(third.id)) as string);
		await addVerdict(db, {
			attemptId: attempt.id,
			source: 'ai',
			outcome: 'inconclusive',
			detail: { schema_version: 1, reason: 'disagreed', agreed: false },
			engineVersion: 'proofs-1'
		});
		const waiting = await loadMockExam(withAi, third, courseId, examId);
		if (waiting.state !== 'result') throw new Error('expected a result');
		expect(waiting.parts[0]).toMatchObject({ outcome: 'pending', selfAssessable: true });
		await selfAssess(withAi, third, courseId, examId, { partId: waiting.parts[0].id, points: 1 });
		const graded = await loadMockExam(withAi, third, courseId, examId);
		if (graded.state !== 'result') throw new Error('expected a result');
		expect(graded.parts[0]).toMatchObject({ outcome: 'partial', source: 'self', awarded: 1 });
	});

	it('gives the XP of the sitting at its end, once', async () => {
		const events = await db.select().from(schema.xpEvent);
		const mine = events.filter((event) => event.userId === learner.id && event.kind === 'mock');
		expect(mine).toHaveLength(1);
		expect(mine[0].xp).toBeGreaterThan(0);
		expect(
			events.filter((event) => event.userId === third.id && event.kind === 'mock')
		).toHaveLength(1);
		expect(
			events.filter((event) => event.userId === alone.id && event.kind === 'mock')
		).toHaveLength(1);
	});

	async function sittingSession(userId: string): Promise<string | undefined> {
		const [row] = (await db.select().from(schema.mockSitting)).filter(
			(sitting) => sitting.userId === userId
		);
		return row?.studySessionId;
	}
});
