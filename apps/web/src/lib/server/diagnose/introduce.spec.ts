import { isHttpError } from '@sveltejs/kit';
import { listSessionAttempts, listSkillStates, listSkills, schema, type Db } from '@teach/db';
import { seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { VerifierUnavailableError, type VerifierClient } from '@teach/verify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	advanceIntroduction,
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
});
