import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	addVerdict,
	createCourse,
	createItem,
	createItemTemplate,
	createSkill,
	listSkillStates,
	resolveAttemptAndUpdateState,
	schema
} from '@teach/db';
import { createHarness, type Harness } from './testing';

/**
 * The integration test of the research review's core package: a state derived under policy
 * version 1 is rebuilt under version 2 by the recompute command, and a reader rebuilds a state
 * that stands under another version than the course's.
 */
describe('teach skills recompute', () => {
	let h: Harness;
	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	const stored = async (courseId: string) =>
		(
			await h.database.pool.query<{ status: string; policy_version: number }>(
				'select status, policy_version from skill_state where course_id = $1',
				[courseId]
			)
		).rows;
	const setPolicy = (courseId: string, version: number) =>
		h.database.pool.query('update course set policy_version = $1 where id = $2', [
			version,
			courseId
		]);

	it('rebuilds a state of version 1 under version 2, and a read does the same', async () => {
		const owner = await h.person({ name: 'Course Owner' });
		const course = await createCourse(h.db, {
			ownerId: owner.id,
			title: 'Recompute',
			policyVersion: 1
		});
		const skill = await createSkill(h.db, { courseId: course.id, slug: 'bayes', name: 'Bayes' });
		const template = await createItemTemplate(h.db, {
			courseId: course.id,
			answerType: 'choice',
			promptTemplateMd: 'Question',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const item = await createItem(h.db, {
			templateId: template.id,
			variantKey: 'v0',
			promptMd: 'Question',
			expected: { schema_version: 1, correct: ['yes'] },
			checkerSpec: { schema_version: 1, primitive: 'key' },
			status: 'active'
		});
		const [row] = await h.db
			.insert(schema.attempt)
			.values({
				userId: owner.id,
				courseId: course.id,
				itemId: item.id,
				mode: 'check',
				answer: { schema_version: 1, choice: 'yes' },
				modality: 'choice',
				confidence: 4,
				durationMs: 30_000,
				policyVersion: 1
			})
			.returning();
		await addVerdict(h.db, {
			attemptId: row!.id,
			source: 'key',
			outcome: 'correct',
			engineVersion: 'key-1'
		});
		await resolveAttemptAndUpdateState(h.db, row!.id);
		// Version 1: one correct check confirms an unseen skill.
		expect(await stored(course.id)).toEqual([{ status: 'consolidating', policy_version: 1 }]);

		await setPolicy(course.id, 2);
		const check = await h.run(['skills', 'recompute', '--course', course.id, '--check']);
		expect(check.status).toBe(1);
		expect(check.out).toMatch(/1 learners, 1 out of step/);
		expect(await stored(course.id)).toEqual([{ status: 'consolidating', policy_version: 1 }]);

		const refused = await h.run(['skills', 'recompute', '--course', course.id]);
		expect(refused.status).toBe(1);
		const rebuilt = await h.run(['skills', 'recompute', '--course', course.id, '--yes']);
		expect(rebuilt.status).toBe(0);
		expect(rebuilt.out).toMatch(/Rebuilt 1 learners in 1 courses\./);
		// Version 2: the same answer counts as a probe and the skill is provisional.
		expect(await stored(course.id)).toEqual([{ status: 'provisional', policy_version: 2 }]);
		const clean = await h.run(['skills', 'recompute', '--course', course.id, '--check']);
		expect(clean.status).toBe(0);

		await setPolicy(course.id, 1);
		const read = await listSkillStates(h.db, owner.id, course.id);
		expect(read.map((state) => [state.status, state.policyVersion])).toEqual([
			['consolidating', 1]
		]);
	});

	it('refuses a course id that is not one', async () => {
		expect((await h.run(['skills', 'recompute', '--course', 'nope', '--check'])).status).toBe(2);
	});
});
