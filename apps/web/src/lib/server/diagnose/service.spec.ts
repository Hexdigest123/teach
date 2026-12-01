import { isHttpError } from '@sveltejs/kit';
import { effectiveStatuses, makeGraph, POLICY_V1, POLICY_V2 } from '@teach/core';
import {
	checkSkillStates,
	diagnosisValidationByKind,
	listSessionAttempts,
	listSkillStates,
	listSkills,
	rebuildSkillStates,
	schema,
	type Db
} from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type CheckResult, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rawAnswer } from '../study/raw-answers.ts';
import { loadStudyPage, submitAnswer } from '../study/service.ts';
import {
	finishReview,
	loadDiagnosePage,
	skipDiagnosis,
	startConfirmation,
	startDiagnosis,
	stopDiagnosis,
	submitProbe,
	type DiagnoseDeps
} from './service.ts';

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
	health: () => Promise.reject(new VerifierUnavailableError('network', 'unused')),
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

describe('the diagnosis on the seeded course under policy version 1', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: DiagnoseDeps;
	let owner: { id: string };
	let stranger: { id: string };
	let courseId: string;
	let itemIds: string[];
	let skillIds: Record<string, string>;

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};
	const keyOf = (itemId: string) => m2Items[itemIds.indexOf(itemId)];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		owner = await newUser('Owner');
		stranger = await newUser('Stranger');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		// This run replays the rules of policy version 1 (the only course of this database).
		await db.update(schema.course).set({ policyVersion: 1 });
		const skills = await listSkills(db, courseId);
		skillIds = Object.fromEntries(skills.map((skill) => [skill.slug, skill.id]));
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			// The course has no graph tables yet: the edges of a small chain are given here.
			edges: () =>
				Promise.resolve([
					{ from: skillIds.arithmetic, to: skillIds.algebra },
					{ from: skillIds.algebra, to: skillIds.matrices }
				])
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('refuses everybody who is not a member, and everybody who is not signed in', async () => {
		expect(await status(loadDiagnosePage(deps, null, courseId))).toBe(401);
		expect(await status(loadDiagnosePage(deps, stranger, courseId))).toBe(404);
		expect(await status(startDiagnosis(deps, stranger, courseId))).toBe(404);
		expect(await status(skipDiagnosis(deps, stranger, courseId))).toBe(404);
		expect(await status(stopDiagnosis(deps, stranger, courseId))).toBe(404);
		expect(await status(finishReview(deps, null, courseId))).toBe(401);
		expect(await status(finishReview(deps, stranger, courseId))).toBe(404);
		expect(await status(startConfirmation(deps, stranger, courseId))).toBe(404);
		expect(await status(submitProbe(deps, stranger, courseId, {}))).toBe(404);
		expect(
			await status(loadDiagnosePage(deps, owner, '00000000-0000-4000-8000-000000000000'))
		).toBe(404);
	});

	it('runs a diagnosis through the real database and leaves provisional statuses', async () => {
		const start = await loadDiagnosePage(deps, owner, courseId);
		expect(start).toMatchObject({ state: 'start', skills: 5, skipped: false });
		const session = await startDiagnosis(deps, owner, courseId);

		// A person who knows arithmetic and algebra, is sure of a wrong answer about matrices and
		// does not know the solution sets and the code task.
		const knows = new Set(['arithmetic', 'algebra']);
		const unsure = new Set(['python', 'sets']);
		const asked: string[] = [];
		let page = await loadDiagnosePage(deps, owner, courseId);
		for (let guard = 0; page.state === 'probe' && guard < 10; guard += 1) {
			const item = keyOf(page.current.item.id);
			asked.push(item.skill);
			// The probe never carries its key.
			expect(JSON.stringify(page)).not.toContain(item.referenceSolutionMd);
			const body = unsure.has(item.skill)
				? {
						sessionId: session.id,
						itemId: page.current.item.id,
						confidence: 1 as const,
						skipped: true
					}
				: {
						sessionId: session.id,
						itemId: page.current.item.id,
						confidence: 4 as const,
						answer: rawAnswer(item.key, knows.has(item.skill))
					};
			expect(await submitProbe(deps, owner, courseId, body)).toEqual({ saved: true });
			// Answering again is the same attempt.
			await submitProbe(deps, owner, courseId, body);
			page = await loadDiagnosePage(deps, owner, courseId);
		}
		if (page.state !== 'result') throw new Error(`expected the result, got ${page.state}`);

		// Each skill was asked at most once; the chain was not walked in full.
		expect(new Set(asked).size).toBe(asked.length);
		expect(asked.length).toBeLessThanOrEqual(5);
		const name = (list: { name: string }[]) => list.map((skill) => skill.name).sort();
		expect(name(page.known)).toEqual(['Algebra and derivatives', 'Arithmetic and probability']);
		expect(name(page.notKnown)).toEqual([
			'Matrices and linear systems',
			'Python functions',
			'Solution sets'
		]);
		expect(page.untested).toEqual([]);
		expect(page.known.find((skill) => skill.name.startsWith('Arithmetic'))).toBeDefined();
		expect(page.notKnown.find((skill) => skill.name.startsWith('Matrices'))?.misconception).toBe(
			true
		);
		expect(page.notKnown.find((skill) => skill.name.startsWith('Python'))?.misconception).toBe(
			false
		);

		// The session counts as finished, once, and nothing answers it any more.
		const attempts = await listSessionAttempts(db, session.id);
		expect(attempts).toHaveLength(asked.length);
		expect(attempts.every((attempt) => attempt.mode === 'diagnose')).toBe(true);
		expect(
			await status(
				submitProbe(deps, owner, courseId, {
					sessionId: session.id,
					itemId: itemIds[0],
					confidence: 3,
					answer: rawAnswer(m2Items[0].key)
				})
			)
		).toBe(409);
		expect(await status(startDiagnosis(deps, owner, courseId))).toBe(409);

		// The stored states are what the status derivation says, and the derivation accepts them:
		// a recompute from the log finds no difference.
		const rows = await listSkillStates(db, owner.id, courseId);
		const folds = new Map(rows.map((row) => [row.skillId, row.counters]));
		const chain = [
			{ from: skillIds.arithmetic, to: skillIds.algebra },
			{ from: skillIds.algebra, to: skillIds.matrices }
		];
		const graph = makeGraph(Object.values(skillIds), chain);
		// This course runs under version 1 (see beforeAll).
		const effective = effectiveStatuses(folds, graph, POLICY_V1);
		expect(effective.get(skillIds.arithmetic)?.status).toBe('provisional');
		expect(effective.get(skillIds.algebra)?.status).toBe('provisional');
		expect(effective.get(skillIds.sets)?.status).toBe('unseen');
		expect(effective.get(skillIds.matrices)?.status).toBe('unseen');
		expect(effective.get(skillIds.python)?.status).toBe('unseen');
		// Nothing a diagnosis does reaches consolidating: only a check does.
		for (const row of rows) expect(['unseen', 'provisional']).toContain(row.status);
		const report = await checkSkillStates(db, {
			userId: owner.id,
			courseId,
			settings: { edges: chain }
		});
		expect(report.differences).toEqual([]);

		// The result is the same when the page is loaded again.
		const again = await loadDiagnosePage(deps, owner, courseId);
		expect(again).toMatchObject({ state: 'result', confirmable: 2 });
	});

	it('confirms a provisional skill only through an ordinary check', async () => {
		const check = await startConfirmation(deps, owner, courseId);
		expect(check.mode).toBe('check');
		const first = await loadStudyPage(deps, owner, courseId, check.id);
		if (first.state !== 'session') throw new Error('expected a session');
		expect(first.total).toBe(2);
		// The skill other skills were inferred from comes first.
		const lead = keyOf(first.current!.item.id);
		expect(lead.skill).toBe('algebra');
		const result = await submitAnswer(deps, owner, courseId, {
			sessionId: check.id,
			itemId: first.current!.item.id,
			confidence: 4,
			answer: rawAnswer(lead.key)
		});
		expect(result.status).toBe('resolved');
		await rebuildSkillStates(db, {
			userId: owner.id,
			courseId,
			settings: {
				edges: [
					{ from: skillIds.arithmetic, to: skillIds.algebra },
					{ from: skillIds.algebra, to: skillIds.matrices }
				]
			}
		});
		const rows = await listSkillStates(db, owner.id, courseId);
		expect(rows.find((row) => row.skillId === skillIds.algebra)?.status).toBe('consolidating');
		// Arithmetic was inferred from a skill that is consolidating now.
		expect(rows.find((row) => row.skillId === skillIds.arithmetic)?.status).toBe('provisional');
	});
});

describe('skipping, stopping and resuming', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: DiagnoseDeps;
	let owner: { id: string };
	let courseId: string;
	let itemIds: string[];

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

	it('resumes at the same probe after leaving, and refuses a probe that is not the current one', async () => {
		const session = await startDiagnosis(deps, owner, courseId);
		const first = await loadDiagnosePage(deps, owner, courseId);
		if (first.state !== 'probe') throw new Error('expected a probe');
		const reloaded = await loadDiagnosePage(deps, owner, courseId);
		if (reloaded.state !== 'probe') throw new Error('expected a probe');
		expect(reloaded.current.item.id).toBe(first.current.item.id);
		expect(reloaded.answered).toBe(0);
		const other = itemIds.find((id) => id !== first.current.item.id)!;
		expect(
			await status(
				submitProbe(deps, owner, courseId, {
					sessionId: session.id,
					itemId: other,
					confidence: 1,
					skipped: true
				})
			)
		).toBe(404);
	});

	it('stopping with answers gives a result and leaves the rest untested', async () => {
		const first = await loadDiagnosePage(deps, owner, courseId);
		if (first.state !== 'probe') throw new Error('expected a probe');
		await submitProbe(deps, owner, courseId, {
			sessionId: first.sessionId,
			itemId: first.current.item.id,
			confidence: 1,
			skipped: true
		});
		await stopDiagnosis(deps, owner, courseId);
		// Policy version 2 shows the answered probe with its solution before the result.
		const review = await loadDiagnosePage(deps, owner, courseId);
		if (review.state !== 'review') throw new Error(`expected the review, got ${review.state}`);
		expect(review.entries).toHaveLength(1);
		expect(review.entries[0]).toMatchObject({ position: 1, skipped: true });
		expect(review.entries[0].referenceHtml).not.toBeNull();
		await finishReview(deps, owner, courseId);
		const page = await loadDiagnosePage(deps, owner, courseId);
		if (page.state !== 'result') throw new Error('expected the result');
		expect(page.probes).toBe(1);
		expect(page.notKnown).toHaveLength(1);
		expect(page.untested).toHaveLength(4);
		expect(page.known).toEqual([]);
	});
});

describe('skipping the diagnosis', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: DiagnoseDeps;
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

	it('starts from zero, earns nothing and can be taken later', async () => {
		await skipDiagnosis(deps, owner, courseId);
		expect(await loadDiagnosePage(deps, owner, courseId)).toMatchObject({
			state: 'start',
			skipped: true
		});
		const sessions = await db.select().from(schema.studySession);
		expect(sessions).toHaveLength(1);
		expect(sessions[0].finishedAt).toBeNull();
		expect(await listSkillStates(db, owner.id, courseId)).toEqual([]);
		await startDiagnosis(deps, owner, courseId);
		expect((await loadDiagnosePage(deps, owner, courseId)).state).toBe('probe');
	});
});

describe('the diagnosis under policy version 2 (integration)', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: DiagnoseDeps;
	let owner: { id: string };
	let courseId: string;
	let itemIds: string[];
	let skillIds: Record<string, string>;
	let stranger: { id: string };
	const idOf = (key: string) => itemIds[m2Items.findIndex((entry) => entry.key === key)];
	const keyOf = (itemId: string) => m2Items[itemIds.indexOf(itemId)];
	const chain = () => [
		{ from: skillIds.arithmetic, to: skillIds.algebra },
		{ from: skillIds.algebra, to: skillIds.matrices }
	];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		[owner] = await db
			.insert(schema.user)
			.values({ name: 'Owner', email: 'owner@example.org' })
			.returning();
		[stranger] = await db
			.insert(schema.user)
			.values({ name: 'Stranger', email: 'stranger@example.org' })
			.returning();
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		const skills = await listSkills(db, courseId);
		skillIds = Object.fromEntries(skills.map((skill) => [skill.slug, skill.id]));
		// The choice about invertible matrices comes first among the matrix tasks, and its wrong
		// option "b" names a misconception of the skill.
		const [named] = await db
			.insert(schema.misconception)
			.values({ skillId: skillIds.matrices, label: 'Symmetric means invertible' })
			.returning();
		// Both ids come from the database; no outside text is put into the statements.
		await db.execute(
			`update item set created_at = '2000-01-01',
				choices = jsonb_set(choices, '{options,1,misconception_id}', '"${named.id}"')
				where id = '${idOf('choice-invertible')}'`
		);
		// A held-out task is never a probe nor a confirmation.
		await db.execute(`update item set heldout = true where id = '${idOf('function-derivative')}'`);
		deps = {
			db,
			check: { verifier },
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			edges: () => Promise.resolve(chain())
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('keeps an unsure wrong answer uncertain, names a misconception, asks a validation probe that changes nothing, and confirms with new tasks', async () => {
		const session = await startDiagnosis(deps, owner, courseId);
		const asked: { skill: string; itemId: string }[] = [];
		let page = await loadDiagnosePage(deps, owner, courseId);
		for (let guard = 0; page.state === 'probe' && guard < 12; guard += 1) {
			const itemId = page.current.item.id;
			const { skill, key } = keyOf(itemId);
			asked.push({ skill, itemId });
			const validating = asked.filter((entry) => entry.skill === 'arithmetic').length > 0;
			const base = { sessionId: session.id, itemId };
			const body =
				skill === 'python'
					? { ...base, confidence: 1 as const, skipped: true }
					: skill === 'sets'
						? { ...base, confidence: 2 as const, answer: rawAnswer(key, false) }
						: skill === 'matrices'
							? { ...base, confidence: 4 as const, answer: rawAnswer(key, false) }
							: { ...base, confidence: 4 as const, answer: rawAnswer(key, !validating) };
			expect(await submitProbe(deps, owner, courseId, body)).toEqual({ saved: true });
			page = await loadDiagnosePage(deps, owner, courseId);
		}
		// Every answered probe comes back with the answer and the reference solution.
		if (page.state !== 'review') throw new Error(`expected the review, got ${page.state}`);
		expect(page.entries.map((entry) => entry.position)).toEqual(asked.map((_, i) => i + 1));
		const python = page.entries.find((entry) => entry.skill === 'Python functions');
		expect(python).toMatchObject({ skipped: true, outcome: 'incorrect' });
		const first = page.entries[0];
		expect(first.display?.length).toBeGreaterThan(0);
		for (const entry of page.entries) expect(entry.referenceHtml).not.toBeNull();
		expect(await status(finishReview(deps, stranger, courseId))).toBe(404);
		await finishReview(deps, owner, courseId);
		page = await loadDiagnosePage(deps, owner, courseId);
		if (page.state !== 'result') throw new Error(`expected the result, got ${page.state}`);

		// Sets was answered wrongly without confidence: probed again with another task.
		const sets = asked.filter((entry) => entry.skill === 'sets');
		expect(sets).toHaveLength(2);
		expect(sets[0].itemId).not.toBe(sets[1].itemId);
		// The held-out task was never asked.
		expect(asked.map((entry) => entry.itemId)).not.toContain(idOf('function-derivative'));
		// Arithmetic was concluded from algebra and asked once more as the validation probe, last.
		expect(asked.at(-1)?.skill).toBe('arithmetic');
		expect(asked.filter((entry) => entry.skill === 'arithmetic')).toHaveLength(1);
		const attempts = await listSessionAttempts(db, session.id);
		expect(attempts.filter((attempt) => attempt.validation).map((a) => a.itemId)).toEqual([
			asked.at(-1)?.itemId
		]);

		expect(page.probes).toBe(asked.length - 1);
		const byName = (list: { name: string }[]) => list.map((skill) => skill.name).sort();
		expect(byName(page.known)).toEqual(['Algebra and derivatives', 'Arithmetic and probability']);
		const matrices = page.notKnown.find((skill) => skill.name.startsWith('Matrices'));
		expect(matrices?.misconceptionNames).toEqual(['Symmetric means invertible']);
		expect(page.notKnown.find((skill) => skill.name === 'Solution sets')?.uncertain).toBe(false);

		// The wrong validation answer changed nothing: arithmetic is still provisional by inference.
		const rows = await listSkillStates(db, owner.id, courseId);
		const effective = effectiveStatuses(
			new Map(rows.map((row) => [row.skillId, row.counters])),
			makeGraph(Object.values(skillIds), chain()),
			POLICY_V2
		);
		expect(effective.get(skillIds.arithmetic)?.status).toBe('provisional');
		const report = await checkSkillStates(db, {
			userId: owner.id,
			courseId,
			settings: { edges: chain() }
		});
		expect(report.differences).toEqual([]);
		expect(await diagnosisValidationByKind(db, courseId)).toEqual([
			{ kind: 'inferred_known', asked: 1, correct: 0 },
			{ kind: 'blocked', asked: 0, correct: 0 }
		]);

		// The confirmation asks neither a probe of the diagnosis nor a held-out or old exam task.
		const check = await startConfirmation(deps, owner, courseId);
		const planned = (check.plan as unknown as { itemIds: string[] }).itemIds;
		expect(planned).toHaveLength(2);
		for (const itemId of planned) {
			expect(attempts.map((attempt) => attempt.itemId)).not.toContain(itemId);
			expect(itemId).not.toBe(idOf('function-derivative'));
		}
	});
});
