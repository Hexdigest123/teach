import type { ValidationReport } from '@teach/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttempt } from './queries/attempt';
import {
	createManualItem,
	listItemSkillLinks,
	queryItemTable,
	querySkillTable,
	queryTemplateTable,
	reviewManualItem,
	reviewTemplate,
	saveValidationReport,
	updateItemTemplate,
	updateManualItem,
	updateSkill
} from './queries/authoring';
import { createCourse } from './queries/course';
import { findServerItem } from './queries/item';
import { createItemTemplate, findItemTemplate, listTemplateSkills } from './queries/item-template';
import { createSkill } from './queries/skill';
import { startStudySession } from './queries/study-session';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const report = (overall: ValidationReport['overall']): ValidationReport => ({
	schema_version: 1,
	ran_at: '2026-11-30T10:00:00.000Z',
	overall,
	isolation: null,
	engine: null,
	fingerprint: 'f',
	gates: [],
	samples: []
});

describe('authoring queries', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	async function fixture() {
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Person', email: `author${++counter}@example.org` })
			.returning();
		const course = await createCourse(db, { ownerId: owner!.id, title: 'Linear algebra' });
		const skill = await createSkill(db, {
			courseId: course.id,
			slug: 'eigenvalues',
			name: 'Eigenvalues'
		});
		const second = await createSkill(db, { courseId: course.id, slug: 'bases', name: 'Bases' });
		return { owner: owner!, course, skill, second };
	}

	const newTemplate = (
		courseId: string,
		skillId: string,
		prompt = 'Find the eigenvalues of {{A}}.'
	) =>
		createItemTemplate(db, {
			courseId,
			answerType: 'set',
			promptTemplateMd: prompt,
			generatorCode: 'def generate(rng): return {}',
			solverCode: 'def solve(p): return {"answer": []}',
			checkerSpec: { schema_version: 1, primitive: 'number_set' },
			createdBy: 'user',
			skills: [{ skillId, role: 'primary' }]
		});

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	describe('skills', () => {
		it('lists with a search, a filter, an order and counts', async () => {
			const { course, skill } = await fixture();
			await newTemplate(course.id, skill.id);
			const all = await querySkillTable(db, course.id, {});
			expect(all.items.map((row) => row.slug)).toEqual(['bases', 'eigenvalues']);
			expect(all.items.find((row) => row.slug === 'eigenvalues')).toMatchObject({
				templates: 1,
				items: 0
			});
			expect((await querySkillTable(db, course.id, { search: 'EIGEN' })).items).toHaveLength(1);
			expect((await querySkillTable(db, course.id, { search: '%' })).total).toBe(0);
			expect(
				(await querySkillTable(db, course.id, { sort: 'templates', direction: 'desc' })).items[0]!
					.slug
			).toBe('eigenvalues');
			expect((await querySkillTable(db, course.id, { status: 'approved' })).total).toBe(0);
		});

		it('keeps the rows of another course out', async () => {
			const first = await fixture();
			const other = await fixture();
			expect((await querySkillTable(db, first.course.id, {})).total).toBe(2);
			expect((await querySkillTable(db, other.course.id, {})).total).toBe(2);
		});

		it('changes a skill', async () => {
			const { skill } = await fixture();
			const changed = await updateSkill(db, skill.id, {
				name: '  Eigenvalues and vectors ',
				examWeight: 0.3
			});
			expect(changed).toMatchObject({ name: 'Eigenvalues and vectors', examWeight: 0.3 });
		});
	});

	describe('templates', () => {
		it('lists only the templates that have a generator', async () => {
			const { course, skill } = await fixture();
			await newTemplate(course.id, skill.id);
			await createManualItem(db, {
				courseId: course.id,
				answerType: 'math',
				promptMd: 'What is 1 + 1?',
				checkerSpec: { schema_version: 1, primitive: 'number', expected: 2 },
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			const page = await queryTemplateTable(db, course.id, {});
			expect(page.total).toBe(1);
			expect(page.items[0]).toMatchObject({ skill: 'Eigenvalues', status: 'draft', report: null });
			expect((await queryTemplateTable(db, course.id, { status: 'validated' })).total).toBe(0);
			expect((await queryTemplateTable(db, course.id, { search: 'eigen' })).total).toBe(1);
			expect((await queryTemplateTable(db, course.id, { answerType: 'math' })).total).toBe(0);
		});

		it('stores a report only for the version of the text it ran on', async () => {
			const { course, skill } = await fixture();
			const template = await newTemplate(course.id, skill.id);
			expect(
				await saveValidationReport(
					db,
					template.id,
					report('passed'),
					'validated',
					template.updatedAt
				)
			).toBe(true);
			const stored = (await findItemTemplate(db, template.id))!;
			expect(stored.status).toBe('validated');
			expect(stored.validationReport).toMatchObject({ overall: 'passed' });
			expect((await queryTemplateTable(db, course.id, {})).items[0]!.report).toBe('passed');

			// The run that read the older text cannot store its report.
			expect(
				await saveValidationReport(
					db,
					template.id,
					report('failed'),
					'rejected',
					template.updatedAt
				)
			).toBe(false);
			expect((await findItemTemplate(db, template.id))!.status).toBe('validated');
		});

		it('takes the report away and makes a draft of a template that is edited', async () => {
			const { course, skill, second } = await fixture();
			const template = await newTemplate(course.id, skill.id);
			await saveValidationReport(
				db,
				template.id,
				report('passed'),
				'validated',
				template.updatedAt
			);
			const edited = await updateItemTemplate(
				db,
				template.id,
				{ promptTemplateMd: 'New text {{A}}' },
				[{ skillId: second.id, role: 'primary' }]
			);
			expect(edited).toMatchObject({
				status: 'draft',
				validationReport: null,
				promptTemplateMd: 'New text {{A}}'
			});
			expect(await listTemplateSkills(db, template.id)).toEqual([
				{ skillId: second.id, role: 'primary' }
			]);
		});

		it('refuses a skill of another course and two primary skills', async () => {
			const { course, skill } = await fixture();
			const other = await fixture();
			const template = await newTemplate(course.id, skill.id);
			await expect(
				updateItemTemplate(db, template.id, {}, [{ skillId: other.skill.id, role: 'primary' }])
			).rejects.toMatchObject({ code: 'skill_not_in_course' });
			await expect(
				updateItemTemplate(db, template.id, {}, [
					{ skillId: skill.id, role: 'primary' },
					{ skillId: other.skill.id, role: 'primary' }
				])
			).rejects.toMatchObject({ code: 'two_primary_skills' });
		});

		it('approves only a template that the gates validated', async () => {
			const { course, skill } = await fixture();
			const template = await newTemplate(course.id, skill.id);
			expect(await reviewTemplate(db, template.id, 'approve')).toBeUndefined();
			await saveValidationReport(db, template.id, report('failed'), 'rejected', template.updatedAt);
			expect(await reviewTemplate(db, template.id, 'approve')).toBeUndefined();

			const fresh = (await findItemTemplate(db, template.id))!;
			await updateItemTemplate(db, template.id, {});
			const again = (await findItemTemplate(db, template.id))!;
			expect(again.updatedAt.getTime()).toBeGreaterThan(fresh.updatedAt.getTime());
			await saveValidationReport(db, template.id, report('passed'), 'validated', again.updatedAt);
			expect((await reviewTemplate(db, template.id, 'approve'))!.status).toBe('approved');
			// Approving twice does nothing.
			expect(await reviewTemplate(db, template.id, 'approve')).toBeUndefined();
			expect((await reviewTemplate(db, template.id, 'retire'))!.status).toBe('retired');
			expect(await reviewTemplate(db, template.id, 'reject')).toBeUndefined();
		});
	});

	describe('hand-written items', () => {
		const spec = { schema_version: 1, primitive: 'number', expected: 2 } as const;

		it('creates the item with a template of its own and lists it', async () => {
			const { course, skill } = await fixture();
			const { itemId, templateId } = await createManualItem(db, {
				courseId: course.id,
				answerType: 'math',
				promptMd: 'What is 1 + 1?',
				checkerSpec: spec,
				expected: { schema_version: 1, value: 2 },
				skills: [{ skillId: skill.id, role: 'primary' }]
			});
			const stored = (await findServerItem(db, itemId))!;
			expect(stored).toMatchObject({
				status: 'draft',
				source: 'manual',
				templateId,
				skillIds: [skill.id]
			});
			const page = await queryItemTable(db, course.id, {});
			expect(page.items[0]).toMatchObject({ id: itemId, skill: 'Eigenvalues', status: 'draft' });
			expect((await queryItemTable(db, course.id, { status: 'active' })).total).toBe(0);
			expect(await listItemSkillLinks(db, itemId)).toEqual([
				{ skillId: skill.id, role: 'primary' }
			]);
		});

		it('is edited as a draft and activated and retired in order', async () => {
			const { course, skill, second } = await fixture();
			const { itemId } = await createManualItem(db, {
				courseId: course.id,
				answerType: 'math',
				promptMd: 'What is 1 + 1?',
				checkerSpec: spec
			});
			expect(await reviewManualItem(db, itemId, 'activate')).toBe(true);
			expect(await reviewManualItem(db, itemId, 'activate')).toBe(false);
			await updateManualItem(
				db,
				itemId,
				{ promptMd: 'What is 2 + 2?', checkerSpec: { ...spec, expected: 4 } },
				[
					{ skillId: second.id, role: 'primary' },
					{ skillId: skill.id, role: 'secondary' }
				]
			);
			const edited = (await findServerItem(db, itemId))!;
			expect(edited).toMatchObject({ status: 'draft', promptMd: 'What is 2 + 2?' });
			expect(edited.skillIds.sort()).toEqual([skill.id, second.id].sort());
			expect(await reviewManualItem(db, itemId, 'retire')).toBe(true);
			expect(await reviewManualItem(db, itemId, 'retire')).toBe(false);
		});

		it('is not edited once somebody has answered it', async () => {
			const { owner, course } = await fixture();
			const { itemId } = await createManualItem(db, {
				courseId: course.id,
				answerType: 'math',
				promptMd: 'What is 1 + 1?',
				checkerSpec: spec
			});
			const session = await startStudySession(db, {
				userId: owner.id,
				courseId: course.id,
				mode: 'check'
			});
			await createAttempt(db, {
				userId: owner.id,
				courseId: course.id,
				itemId,
				studySessionId: session.id,
				mode: 'check',
				answer: { schema_version: 1, value: 2 },
				modality: 'math'
			});
			await expect(updateManualItem(db, itemId, { promptMd: 'Changed' })).rejects.toMatchObject({
				code: 'has_attempts'
			});
			expect((await findServerItem(db, itemId))!.promptMd).toBe('What is 1 + 1?');
		});

		it('does not reach into another course', async () => {
			const { course, skill } = await fixture();
			const other = await fixture();
			await expect(
				createManualItem(db, {
					courseId: course.id,
					answerType: 'math',
					promptMd: 'x',
					checkerSpec: spec,
					skills: [{ skillId: other.skill.id, role: 'primary' }]
				})
			).rejects.toMatchObject({ code: 'skill_not_in_course' });
			// Nothing was left behind by the failed transaction.
			expect(
				(
					await db
						.select()
						.from(schema.itemTemplate)
						.where(eq(schema.itemTemplate.courseId, course.id))
				).length
			).toBe(0);
			void skill;
		});
	});
});
