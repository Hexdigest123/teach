import { isHttpError } from '@sveltejs/kit';
import {
	addVerdict,
	createItem,
	createItemTemplate,
	findAttempt,
	findServerItem,
	listVerdicts,
	schema,
	type Db
} from '@teach/db';
import { ProofError, submitProof } from '@teach/proofs/store';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { seedProofCourse } from '@teach/proofs/tasks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	loadProofIndex,
	loadProofPage,
	loadProofState,
	submitProofAnswer,
	submitSelfAssessment,
	type ProofDeps
} from './service.ts';

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

const proof = 'Let a = 2k and b = 2m. Then a + b = 2k + 2m = 2(k + m), which is even.';

describe('the proof service', () => {
	let database: TestDatabase;
	let db: Db;
	const queued: { attemptId: string }[] = [];
	let deps: ProofDeps;
	let owner: { id: string };
	let outsider: { id: string };
	let courseId: string;
	let proofItemId: string;
	let structuredItemId: string;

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
		outsider = await newUser('Outsider');
		const seeded = await seedProofCourse(db, owner.id);
		courseId = seeded.course.id;
		proofItemId = seeded.proofItemId;
		structuredItemId = seeded.structuredItemIds[0]!;
		deps = {
			db,
			enqueueAssessments: (target) => {
				queued.push(target);
				return Promise.resolve();
			}
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('refuses everyone who is not signed in or not a member, with the same answer', async () => {
		for (const user of [null, outsider]) {
			const expected = user === null ? 401 : 404;
			expect(await status(loadProofIndex(deps, user, courseId))).toBe(expected);
			expect(await status(loadProofPage(deps, user, courseId, proofItemId, null))).toBe(expected);
			expect(
				await status(
					submitProofAnswer(deps, user, courseId, proofItemId, { text: proof, confidence: 3 })
				)
			).toBe(expected);
			expect(
				await status(
					submitSelfAssessment(deps, user, courseId, crypto.randomUUID(), { ticked: [] })
				)
			).toBe(expected);
			expect(await status(loadProofState(deps, user, courseId, crypto.randomUUID()))).toBe(
				expected
			);
		}
	});

	it('shows only proof tasks, and refuses another kind of item on the proof screen', async () => {
		const index = await loadProofIndex(deps, owner, courseId);
		expect(index.tasks.map((task) => task.id)).toEqual([proofItemId]);
		expect(await status(loadProofPage(deps, owner, courseId, structuredItemId, null))).toBe(404);
		expect(
			await status(
				submitProofAnswer(deps, owner, courseId, structuredItemId, { text: proof, confidence: 3 })
			)
		).toBe(404);
	});

	it('shows and takes only proofs of check templates that are not held out', async () => {
		const own = (await findServerItem(db, proofItemId))!;
		const make = async (key: string, purpose: 'probe' | 'check', heldout: boolean) => {
			const template = await createItemTemplate(db, {
				courseId,
				answerType: 'proof',
				purpose,
				promptTemplateMd: key,
				skills: own.skillIds.map((skillId) => ({ skillId, role: 'primary' as const }))
			});
			return (
				await createItem(db, {
					templateId: template.id,
					variantKey: key,
					promptMd: key,
					checkerSpec: own.key.checkerSpec,
					referenceSolutionMd: own.key.referenceSolutionMd,
					heldout,
					status: 'active'
				})
			).id;
		};
		const probe = await make('probe-proof', 'probe', false);
		const mock = await make('mock-proof', 'check', true);
		const index = await loadProofIndex(deps, owner, courseId);
		expect(index.tasks.map((task) => task.id)).toEqual([proofItemId]);
		for (const itemId of [probe, mock]) {
			expect(await status(loadProofPage(deps, owner, courseId, itemId, null))).toBe(404);
			expect(
				await status(
					submitProofAnswer(deps, owner, courseId, itemId, { text: proof, confidence: 3 })
				)
			).toBe(404);
			await expect(
				submitProof(db, { userId: owner.id, courseId, itemId, text: proof })
			).rejects.toThrow(ProofError);
		}
	});

	it('keeps the assessment back until the learner has assessed themself, and keeps attempts private', async () => {
		const first = await submitProofAnswer(deps, owner, courseId, proofItemId, {
			text: proof,
			confidence: 3
		});
		expect(first.status).toBe('self');
		expect(queued).toHaveLength(1);

		// The two assessments finish before the learner has ticked anything.
		const attemptId = first.attemptId;
		await addVerdict(db, {
			attemptId,
			source: 'ai',
			outcome: 'correct',
			score: 1,
			detail: { schema_version: 1, reason: 'agreed', assessments: [] },
			engineVersion: 'test-1'
		});
		const before = await loadProofState(deps, owner, courseId, attemptId);
		expect(before.status).toBe('self');
		expect(JSON.stringify(before)).not.toContain('aiOutcome');

		expect(await status(loadProofState(deps, outsider, courseId, attemptId))).toBe(404);
		expect(
			await status(submitSelfAssessment(deps, outsider, courseId, attemptId, { ticked: [] }))
		).toBe(404);

		const resolved = await submitSelfAssessment(deps, owner, courseId, attemptId, {
			ticked: ['setup', 'sum', 'conclude', 'made-up']
		});
		expect(resolved).toMatchObject({ status: 'resolved', outcome: 'correct', source: 'ai+self' });
		expect(await findAttempt(db, attemptId)).toMatchObject({ outcomeSource: 'ai+self' });

		// A second assessment of the same attempt changes nothing.
		await submitSelfAssessment(deps, owner, courseId, attemptId, { ticked: [] });
		expect((await listVerdicts(db, attemptId)).filter((v) => v.source === 'self')).toHaveLength(1);
	});

	it('refuses a body the route does not read, and a proof that is too long', async () => {
		expect(
			await status(
				submitProofAnswer(deps, owner, courseId, proofItemId, { text: 5, confidence: 3 })
			)
		).toBe(400);
		expect(
			await status(
				submitProofAnswer(deps, owner, courseId, proofItemId, { text: proof, confidence: 9 })
			)
		).toBe(400);
		expect(
			await status(
				submitProofAnswer(deps, owner, courseId, proofItemId, {
					text: 'x'.repeat(20_001),
					confidence: 3
				})
			)
		).toBe(400);
	});
});
