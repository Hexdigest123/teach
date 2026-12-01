import { createCourse, createItemTemplate, createSkill, skillTemplates } from '@teach/db';
import { generateSkillTemplates, type FactoryContext } from '@teach/factory';
import { stubGateway } from '@teach/factory/testing';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './testing';

/**
 * `teach factory backfill` on a course made before practice templates and stepped worked
 * examples: it lists the skill, queues its generation job once, and the job (run here against
 * the stub model gateway, never a real provider) writes the missing units, after which nothing
 * is missing.
 */
describe('teach factory backfill', () => {
	let h: Harness;
	let courseId: string;
	let skillId: string;
	const jobIds: string[] = [];

	beforeAll(async () => {
		h = await createHarness();
		const owner = await h.person({ name: 'Course Owner' });
		const course = await createCourse(h.db, { ownerId: owner.id, title: 'Eigenvalues' });
		courseId = course.id;
		const skill = await createSkill(h.db, {
			courseId,
			slug: 'eigenvalues',
			name: 'Compute the eigenvalues of a 2x2 matrix',
			status: 'approved'
		});
		skillId = skill.id;
		for (const purpose of ['check', 'probe', 'worked_example'] as const) {
			await createItemTemplate(h.db, {
				courseId,
				answerType: 'set',
				purpose,
				promptTemplateMd: `An old ${purpose} template`,
				skills: [{ skillId, role: 'primary' }]
			});
		}
	});
	afterAll(async () => {
		// The queued job lives in the Redis database of the CLI tests; it is taken out again.
		const system = createJobSystem({
			db: h.db,
			redisUrl: new URL('/11', process.env.REDIS_URL ?? 'redis://localhost:6379').href,
			definitions: jobDefinitions
		});
		for (const id of jobIds) await (await system.queue('generate').getJob(id))?.remove();
		await system.close();
		await h.cleanup();
	});

	const runs = async () =>
		(
			await h.database.pool.query<{ id: string; input: Record<string, unknown> }>(
				"select id, input from job_run where kind = 'factory.generate-skill'"
			)
		).rows;

	it('lists the skill, queues its job once, and finds nothing after the job ran', async () => {
		const check = await h.run(['factory', 'backfill', '--course', courseId, '--check']);
		expect(check.status).toBe(1);
		expect(check.out).toMatch(/eigenvalues: practice template, worked example with steps/);
		expect(check.out).toMatch(/1 skills in 1 of 1 courses lack units\./);
		expect(await runs()).toHaveLength(0);

		expect((await h.run(['factory', 'backfill', '--course', courseId])).status).toBe(1);
		const queued = await h.run(['factory', 'backfill', '--course', courseId, '--yes']);
		expect(queued.status).toBe(0);
		expect(queued.out).toMatch(/Queued 1, already queued 0, already done 0\./);
		const [run] = await runs();
		jobIds.push(run!.id);
		expect(run!.input).toMatchObject({ courseId, skillId });
		const again = await h.run(['factory', 'backfill', '--course', courseId, '--yes']);
		expect(again.out).toMatch(/Queued 0, already queued 1, already done 0\./);
		expect(await runs()).toHaveLength(1);

		// The worker's job, against the stub gateway.
		const { gateway } = stubGateway();
		const ctx: FactoryContext = {
			db: h.db,
			courseId,
			locale: 'en',
			userId: null,
			jobRunId: run!.id,
			gateway,
			ports: {} as FactoryContext['ports'],
			enqueue: () => Promise.resolve({ outcome: 'queued' as const }),
			clock: () => Date.now()
		};
		const result = await generateSkillTemplates(ctx, skillId);
		expect(result?.created.length).toBeGreaterThanOrEqual(2);
		const templates = await skillTemplates(h.db, skillId);
		expect(templates.some((t) => t.purpose === 'practice')).toBe(true);
		expect(templates.some((t) => t.purpose === 'worked_example' && t.hasWorkedSteps)).toBe(true);

		const clean = await h.run(['factory', 'backfill', '--course', courseId, '--check']);
		expect(clean.status).toBe(0);
		expect(clean.out).toMatch(/0 skills in 0 of 1 courses lack units\./);
	});

	it('refuses a course id that is not one', async () => {
		expect((await h.run(['factory', 'backfill', '--course', 'nope', '--check'])).status).toBe(2);
	});

	it('queues the grouping of a course into units once, keyed by its approved skills', async () => {
		const units = async () =>
			(
				await h.database.pool.query<{ id: string; input: Record<string, unknown> }>(
					"select id, input from job_run where kind = 'factory.units'"
				)
			).rows;
		expect((await h.run(['factory', 'units', courseId])).status).toBe(1);
		expect(await units()).toHaveLength(0);
		const queued = await h.run(['factory', 'units', courseId, '--yes']);
		expect(queued.status).toBe(0);
		expect(queued.out).toMatch(/Queued the units of/);
		const [run] = await units();
		jobIds.push(run!.id);
		expect(run!.input).toMatchObject({ courseId });
		const again = await h.run(['factory', 'units', courseId, '--yes']);
		expect(again.out).toMatch(/already queued/);
		expect(await units()).toHaveLength(1);
		expect((await h.run(['factory', 'units', 'nope', '--yes'])).status).toBe(2);
		expect(
			(await h.run(['factory', 'units', '0197a0a0-0000-7000-8000-0000000000aa', '--yes'])).status
		).toBe(1);
	});
});
