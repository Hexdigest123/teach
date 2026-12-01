import { isHttpError } from '@sveltejs/kit';
import {
	createItem,
	createItemTemplate,
	lastAttemptTimes,
	listSessionAttempts,
	listSkillStates,
	listSkills,
	schema,
	type Db,
	type ItemTemplate
} from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	advanceIntroduction,
	explainIntroStep,
	loadIntroducePage,
	startIntroduction,
	submitIntroAnswer,
	type IntroduceDeps
} from './introduce.ts';

const verifier: VerifierClient = {
	check: () => Promise.reject(new VerifierUnavailableError('network', 'down')),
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

describe('the introduction of a skill', () => {
	let database: TestDatabase;
	let db: Db;
	let deps: IntroduceDeps;
	let owner: { id: string };
	let stranger: { id: string };
	let courseId: string;
	let skillIds: Record<string, string>;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		const newUser = async (name: string) => {
			const [row] = await db
				.insert(schema.user)
				.values({ name, email: `${name.toLowerCase()}@example.org` })
				.returning();
			return row;
		};
		owner = await newUser('Owner');
		stranger = await newUser('Stranger');
		courseId = (await seedM2Course(db, owner.id)).course.id;
		skillIds = Object.fromEntries(
			(await listSkills(db, courseId)).map((skill) => [skill.slug, skill.id])
		);
		deps = {
			db,
			check: { verifier },
			// The check cannot finish: the answers stay pending, which an introduction lives with.
			enqueueCheck: () => Promise.resolve(),
			enqueueExplanation: () => Promise.resolve(),
			edges: () => Promise.resolve([{ from: skillIds.arithmetic, to: skillIds.algebra }])
		};
	});
	afterAll(async () => {
		await database.drop();
	});

	it('refuses everybody who is not a member', async () => {
		expect(await status(loadIntroducePage(deps, null, courseId, null, null))).toBe(401);
		expect(await status(loadIntroducePage(deps, stranger, courseId, null, null))).toBe(404);
		expect(
			await status(startIntroduction(deps, stranger, courseId, skillIds.arithmetic, false))
		).toBe(404);
		expect(await status(submitIntroAnswer(deps, stranger, courseId, {}))).toBe(404);
		expect(await status(advanceIntroduction(deps, stranger, courseId, owner.id))).toBe(404);
		expect(await status(explainIntroStep(deps, null, courseId, {}))).toBe(401);
		expect(
			await status(
				explainIntroStep(deps, stranger, courseId, {
					sessionId: owner.id,
					step: 0,
					principle: 'x'
				})
			)
		).toBe(404);
	});

	it('lists the skills with the gate, and holds back a skill whose prerequisite is not known', async () => {
		const page = await loadIntroducePage(deps, owner, courseId, null, null);
		if (page.state !== 'choose') throw new Error('expected the choice');
		const algebra = page.skills.find((skill) => skill.id === skillIds.algebra)!;
		expect(algebra.ready).toBe(false);
		expect(algebra.needs).toEqual(['Arithmetic and probability']);
		expect(page.skills.find((skill) => skill.id === skillIds.arithmetic)?.ready).toBe(true);
		expect(await status(startIntroduction(deps, owner, courseId, skillIds.algebra, false))).toBe(
			409
		);
		// The learner may introduce anyway, for this skill.
		const session = await startIntroduction(deps, owner, courseId, skillIds.algebra, true);
		expect((session.plan as unknown as { override?: boolean }).override).toBe(true);
	});

	it('leads through the steps, stores answers as introduction attempts and starts the skill', async () => {
		const session = await startIntroduction(deps, owner, courseId, skillIds.arithmetic, false);
		// Starting again returns the open introduction.
		expect((await startIntroduction(deps, owner, courseId, skillIds.arithmetic, false)).id).toBe(
			session.id
		);
		const plan = session.plan as unknown as {
			level: string;
			steps: { kind: string; itemId: string }[];
		};
		expect(plan.level).toBe('novice');
		expect(plan.steps[0].kind).toBe('predict');

		let page = await loadIntroducePage(deps, owner, courseId, null, session.id);
		for (let guard = 0; page.state === 'step' && guard < 10; guard += 1) {
			if (page.step.kind !== 'example') {
				// Not the task of the step: refused. The task of the step: stored.
				const current = page.step.task.item.id;
				const wrong = plan.steps.find((step) => step.itemId !== current)!.itemId;
				expect(
					await status(
						submitIntroAnswer(deps, owner, courseId, {
							sessionId: session.id,
							itemId: wrong,
							confidence: 1,
							skipped: true
						})
					)
				).toBe(404);
				// Moving on before answering is refused.
				expect(await status(advanceIntroduction(deps, owner, courseId, session.id))).toBe(409);
				await submitIntroAnswer(deps, owner, courseId, {
					sessionId: session.id,
					itemId: page.step.task.item.id,
					confidence: 1,
					skipped: true
				});
			}
			await advanceIntroduction(deps, owner, courseId, session.id);
			page = await loadIntroducePage(deps, owner, courseId, null, session.id);
		}
		expect(page.state).toBe('done');

		const attempts = await listSessionAttempts(db, session.id);
		expect(attempts.length).toBeGreaterThan(0);
		expect(attempts.every((attempt) => attempt.mode === 'introduce')).toBe(true);
		const finished = (await db.select().from(schema.studySession)).find((s) => s.id === session.id);
		expect(finished?.finishedAt).not.toBeNull();

		// The first introduction made the skill a skill in learning.
		const rows = await listSkillStates(db, owner.id, courseId);
		expect(rows.find((row) => row.skillId === skillIds.arithmetic)?.status).toBe('learning');
		// An answer after the end is refused.
		expect(
			await status(
				submitIntroAnswer(deps, owner, courseId, {
					sessionId: session.id,
					itemId: plan.steps[0].itemId,
					confidence: 1,
					skipped: true
				})
			)
		).toBe(409);
	});

	it('cuts the completion step from a worked example, asks why each step holds, and counts a read example as seen', async () => {
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		await db.insert(schema.courseMember).values({ courseId, userId: learner.id, role: 'learner' });
		const associative = 'Addition is associative';
		const commutative = 'Addition is commutative';
		const template = (label: string) =>
			createItemTemplate(db, {
				courseId,
				answerType: 'math',
				purpose: 'worked_example',
				promptTemplateMd: label,
				status: 'approved',
				skills: [{ skillId: skillIds.arithmetic, role: 'primary' }]
			});
		const example = (of: ItemTemplate, key: string, n: number) =>
			createItem(db, {
				templateId: of.id,
				variantKey: key,
				promptMd: `Add the numbers up to ${n}.`,
				checkerSpec: { schema_version: 1, primitive: 'number' },
				expected: { schema_version: 1, answer: n },
				referenceSolutionMd: `It is ${n}.`,
				workedSteps: {
					schema_version: 1,
					steps: [
						{ text_md: 'Write the sum.', principle: associative },
						{ text_md: 'Reorder the terms.', principle: commutative },
						{ text_md: `The sum is ${n}.`, principle: associative }
					]
				},
				status: 'active'
			});
		const [first, second] = [await template('A'), await template('B')];
		const a1 = await example(first, 'a1', 4);
		const a2 = await example(first, 'a2', 5);
		const b1 = await example(second, 'b1', 6);

		const session = await startIntroduction(deps, learner, courseId, skillIds.arithmetic, false);
		const plan = session.plan as unknown as {
			steps: { kind: string; itemId: string; hidden?: number }[];
		};
		// Two examples from two templates; the completion task is a third variant with its last step hidden.
		expect(plan.steps.filter((step) => step.kind === 'example').map((step) => step.itemId)).toEqual(
			[a1.id, b1.id]
		);
		expect(plan.steps.at(-1)).toEqual({ kind: 'completion', itemId: a2.id, hidden: 1 });

		let page = await loadIntroducePage(deps, learner, courseId, null, session.id);
		for (let guard = 0; page.state === 'step' && guard < 10; guard += 1) {
			const step = page.step;
			if (step.kind === 'example') {
				expect(step.principles).toEqual([associative, commutative]);
				expect(step.workedSteps.map((entry) => entry.principle)).toEqual([null, null, null]);
				// Every step is explained before the learner goes on; the first choice is kept.
				expect(await status(advanceIntroduction(deps, learner, courseId, session.id))).toBe(409);
				const explain = (index: number, principle: string) =>
					explainIntroStep(deps, learner, courseId, {
						sessionId: session.id,
						step: index,
						principle
					});
				expect(await explain(0, commutative)).toEqual({ correct: false, principle: associative });
				expect(await explain(0, associative)).toEqual({ correct: false, principle: associative });
				expect(await status(explain(1, 'Something else'))).toBe(422);
				expect(await explain(1, commutative)).toEqual({ correct: true, principle: commutative });
				await explain(2, associative);
				const read = await loadIntroducePage(deps, learner, courseId, null, session.id);
				if (read.state !== 'step') throw new Error('expected the example');
				expect(read.step.workedSteps.map((entry) => entry.correct)).toEqual([false, true, true]);
			} else {
				if (step.kind === 'completion') {
					expect(step.task.item.id).toBe(a2.id);
					expect(step.hiddenSteps).toBe(1);
					expect(step.workedSteps.map((entry) => entry.principle)).toEqual([
						associative,
						commutative
					]);
				}
				await submitIntroAnswer(deps, learner, courseId, {
					sessionId: session.id,
					itemId: step.task.item.id,
					confidence: 1,
					skipped: true
				});
			}
			await advanceIntroduction(deps, learner, courseId, session.id);
			page = await loadIntroducePage(deps, learner, courseId, null, session.id);
		}
		expect(page.state).toBe('done');
		// The read examples are seen when a variant is chosen; the attempts never include them.
		const seen = await lastAttemptTimes(db, learner.id, courseId);
		expect(seen.has(a1.id) && seen.has(b1.id) && seen.has(a2.id)).toBe(true);
		const attempts = await listSessionAttempts(db, session.id);
		expect(attempts.map((attempt) => attempt.itemId)).not.toContain(a1.id);
	});
});
