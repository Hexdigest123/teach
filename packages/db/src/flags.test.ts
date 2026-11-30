import type { FlagKind } from '@teach/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addVerdict, listVerdicts } from './queries/attempt';
import { createCourse } from './queries/course';
import {
	applyTemplateRules,
	createFlag,
	FlagError,
	reinstateTemplate,
	resolveFlag
} from './queries/flag';
import { createItem, listServerItems } from './queries/item';
import { createItemTemplate } from './queries/item-template';
import { createSkill } from './queries/skill';
import {
	checkSkillStates,
	listSkillStates,
	resolveAttemptAndUpdateState
} from './queries/skill-state';
import {
	applyBulkReview,
	BulkError,
	listCleanTemplates,
	markSampleReviewed,
	rejectSampled,
	startBulkReview
} from './queries/template-review';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const random = { next: () => Math.random() };

describe('flags, appeals and bulk approval against the real database', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	const person = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name}${++counter}@example.org`, timeZone: 'Europe/Berlin' })
			.returning();
		return row!;
	};

	/** A course with one skill, one approved template and `variants` active items. */
	async function world(variants = 6) {
		const editor = await person('editor');
		const course = await createCourse(db, { ownerId: editor.id, title: 'Linear algebra' });
		const skill = await createSkill(db, { courseId: course.id, slug: 's', name: 'Skill' });
		const template = await createItemTemplate(db, {
			courseId: course.id,
			answerType: 'choice',
			promptTemplateMd: 'Question',
			generatorCode: 'def generate(rng): return {}',
			status: 'approved',
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		const items = [];
		for (let v = 0; v < variants; v++) {
			items.push(
				await createItem(db, {
					templateId: template.id,
					variantKey: `v${v}`,
					promptMd: `Question ${v}`,
					expected: { schema_version: 1, correct: ['yes'] },
					checkerSpec: { schema_version: 1, primitive: 'choice' },
					status: 'active'
				})
			);
		}
		return { editor, course, skill, template, items };
	}
	type World = Awaited<ReturnType<typeof world>>;

	async function answer(w: World, learnerId: string, itemIndex: number, ok: boolean, at = 0) {
		const [row] = await db
			.insert(schema.attempt)
			.values({
				userId: learnerId,
				courseId: w.course.id,
				itemId: w.items[itemIndex]!.id,
				mode: 'check',
				confidence: 3,
				answer: { schema_version: 1, choice: ok ? 'yes' : 'no' },
				modality: 'choice',
				durationMs: 30_000,
				submittedAt: new Date(Date.UTC(2026, 5, 1, 8, at)),
				policyVersion: 1
			})
			.returning();
		await addVerdict(db, {
			attemptId: row!.id,
			source: 'key',
			outcome: ok ? 'correct' : 'incorrect',
			engineVersion: 'key-1'
		});
		await resolveAttemptAndUpdateState(db, row!.id);
		return row!;
	}

	const flag = (w: World, userId: string, itemIndex: number, kind: FlagKind, extra = {}) =>
		createFlag(db, {
			courseId: w.course.id,
			itemId: w.items[itemIndex]!.id,
			userId,
			kind,
			...extra
		});
	const statusOfTemplate = async (id: string) =>
		(await db.select().from(schema.itemTemplate).where(eq(schema.itemTemplate.id, id)))[0]!.status;
	const statusOf = async (itemId: string) =>
		(await db.select().from(schema.item).where(eq(schema.item.id, itemId)))[0]!.status;

	describe('flags', () => {
		it('stores one open flag per learner, item and kind', async () => {
			const w = await world();
			const learner = await person('learner');
			const first = await flag(w, learner.id, 0, 'ambiguous', { note: ' unclear ' });
			expect(first).toMatchObject({ created: true, itemSuspended: false });
			expect(first.flag.note).toBe('unclear');
			const again = await flag(w, learner.id, 0, 'ambiguous');
			expect(again.created).toBe(false);
			expect(again.flag.id).toBe(first.flag.id);
			expect(await statusOf(w.items[0]!.id)).toBe('active');
		});

		it('suspends the item at the second learner and no earlier', async () => {
			const w = await world();
			const [a, b] = [await person('a'), await person('b')];
			await flag(w, a.id, 1, 'wrong_answer');
			await flag(w, a.id, 1, 'ambiguous');
			expect(await statusOf(w.items[1]!.id)).toBe('active');
			const second = await flag(w, b.id, 1, 'wrong_answer');
			expect(second.itemSuspended).toBe(true);
			expect(await statusOf(w.items[1]!.id)).toBe('suspended');
			// What a session is drawn from no longer holds it.
			const served = await listServerItems(db, w.course.id, { status: 'active' });
			expect(served.map((entry) => entry.id)).not.toContain(w.items[1]!.id);
			expect(served).toHaveLength(w.items.length - 1);
		});

		it("refuses a note that is too long, an item of another course and a stranger's attempt", async () => {
			const w = await world();
			const other = await world();
			const learner = await person('learner');
			await expect(flag(w, learner.id, 0, 'other', { note: 'x'.repeat(1001) })).rejects.toThrow(
				FlagError
			);
			await expect(
				createFlag(db, {
					courseId: other.course.id,
					itemId: w.items[0]!.id,
					userId: learner.id,
					kind: 'other'
				})
			).rejects.toMatchObject({ code: 'not_found' });
			const attempt = await answer(w, (await person('owner')).id, 0, false);
			await expect(
				flag(w, learner.id, 0, 'verdict_appeal', { attemptId: attempt.id })
			).rejects.toMatchObject({ code: 'attempt_not_yours' });
			await expect(flag(w, learner.id, 0, 'verdict_appeal')).rejects.toMatchObject({
				code: 'attempt_not_yours'
			});
		});

		it('suspends a template whose variants are flagged far more than the rest', async () => {
			const w = await world(10);
			const rest = await world(10);
			const learner = await person('learner');
			const helper = await person('helper');
			for (let i = 0; i < 3; i++) await flag(w, learner.id, i, 'wrong_answer');
			// One learner alone does not suspend a template, and another course is not compared.
			expect(await statusOfTemplate(w.template.id)).toBe('approved');
			expect(await applyTemplateRules(db, rest.course.id)).toEqual([]);
			const last = await flag(w, helper.id, 3, 'wrong_answer');
			expect(last.templateSuspended).toBe(true);
			expect(await statusOfTemplate(w.template.id)).toBe('suspended');
			const served = (
				await db.select().from(schema.item).where(eq(schema.item.templateId, w.template.id))
			).filter((i) => i.status === 'active');
			expect(served).toHaveLength(0);

			// Dismissed flags do not hold items back when the template comes back.
			await db
				.update(schema.itemFlag)
				.set({ status: 'dismissed', resolvedAt: new Date() })
				.where(eq(schema.itemFlag.courseId, w.course.id));
			expect(await reinstateTemplate(db, w.course.id, w.template.id)).toBe(true);
			expect(await statusOf(w.items[0]!.id)).toBe('active');
		});
	});

	describe('an appeal', () => {
		it("corrects the verdict and the learner's state, and keeps the log", async () => {
			const w = await world();
			const learner = await person('learner');
			const wrong = await answer(w, learner.id, 0, false, 0);
			await answer(w, learner.id, 1, true, 5);
			const before = await listSkillStates(db, learner.id, w.course.id);

			const appeal = await flag(w, learner.id, 0, 'verdict_appeal', {
				attemptId: wrong.id,
				note: 'I answered yes'
			});
			expect(appeal.flag.attemptId).toBe(wrong.id);
			// The second appeal of the same verdict is the first.
			expect(
				(await flag(w, learner.id, 0, 'verdict_appeal', { attemptId: wrong.id })).created
			).toBe(false);

			const attemptsBefore = (await db.select().from(schema.attempt)).length;
			const done = await resolveFlag(db, {
				courseId: w.course.id,
				flagId: appeal.flag.id,
				editorId: w.editor.id,
				decision: 'accept',
				outcome: 'correct',
				note: 'the key was wrong'
			});
			expect(done.corrected).toMatchObject({
				from: 'incorrect',
				to: 'correct',
				userId: learner.id
			});
			expect(done.itemSuspended).toBe(false);

			const [after] = await db.select().from(schema.attempt).where(eq(schema.attempt.id, wrong.id));
			expect(after!.outcome).toBe('correct');
			expect(after!.outcomeSource).toBe('key');
			expect(after!.fsrsGrade).not.toBeNull();
			// The attempt log only grew by verdicts: no attempt was added or removed.
			expect((await db.select().from(schema.attempt)).length).toBe(attemptsBefore);
			const verdicts = await listVerdicts(db, wrong.id);
			expect(verdicts.map((v) => [v.source, v.outcome, v.engineVersion])).toEqual([
				['key', 'incorrect', 'key-1'],
				['key', 'correct', 'appeal-1']
			]);

			const now = await listSkillStates(db, learner.id, w.course.id);
			expect(JSON.stringify(now)).not.toBe(JSON.stringify(before));
			const report = await checkSkillStates(db, { userId: learner.id, courseId: w.course.id });
			expect(report.differences).toEqual([]);
			expect(report.missingReviews).toEqual([]);

			await expect(
				resolveFlag(db, {
					courseId: w.course.id,
					flagId: appeal.flag.id,
					editorId: w.editor.id,
					decision: 'dismiss'
				})
			).rejects.toMatchObject({ code: 'already_resolved' });
		});

		it('leaves the attempt alone when dismissed, and suspends the item when the checker was at fault', async () => {
			const w = await world();
			const learner = await person('learner');
			const wrong = await answer(w, learner.id, 0, false);
			const appeal = await flag(w, learner.id, 0, 'verdict_appeal', { attemptId: wrong.id });
			const dismissed = await resolveFlag(db, {
				courseId: w.course.id,
				flagId: appeal.flag.id,
				editorId: w.editor.id,
				decision: 'dismiss'
			});
			expect(dismissed.corrected).toBeNull();
			expect((await listVerdicts(db, wrong.id)).length).toBe(1);

			const second = await answer(w, learner.id, 2, false, 10);
			const appeal2 = await flag(w, learner.id, 2, 'verdict_appeal', { attemptId: second.id });
			await expect(
				resolveFlag(db, {
					courseId: w.course.id,
					flagId: appeal2.flag.id,
					editorId: w.editor.id,
					decision: 'accept'
				})
			).rejects.toMatchObject({ code: 'outcome_missing' });
			const accepted = await resolveFlag(db, {
				courseId: w.course.id,
				flagId: appeal2.flag.id,
				editorId: w.editor.id,
				decision: 'accept',
				outcome: 'correct',
				checkerAtFault: true
			});
			expect(accepted.itemSuspended).toBe(true);
			expect(await statusOf(w.items[2]!.id)).toBe('suspended');
		});

		it('suspends the item at once for an accepted plain flag', async () => {
			const w = await world();
			const learner = await person('learner');
			const created = await flag(w, learner.id, 3, 'wrong_answer');
			const done = await resolveFlag(db, {
				courseId: w.course.id,
				flagId: created.flag.id,
				editorId: w.editor.id,
				decision: 'accept'
			});
			expect(done.itemSuspended).toBe(true);
			// Another course's editor cannot resolve it.
			const stranger = await world();
			await expect(
				resolveFlag(db, {
					courseId: stranger.course.id,
					flagId: created.flag.id,
					editorId: stranger.editor.id,
					decision: 'dismiss'
				})
			).rejects.toMatchObject({ code: 'not_found' });
		});
	});

	describe('bulk approval', () => {
		async function clean(courseId: string, skillId: string, n: number) {
			const ids: string[] = [];
			for (let i = 0; i < n; i++) {
				const template = await createItemTemplate(db, {
					courseId,
					answerType: 'choice',
					promptTemplateMd: `Template ${i}`,
					generatorCode: 'def generate(rng): return {}',
					status: 'validated',
					skills: [{ skillId, role: 'primary' }]
				});
				await db
					.update(schema.itemTemplate)
					.set({
						validationReport: {
							schema_version: 1,
							overall: 'passed',
							fingerprint: `f${i}`,
							gates: [{ id: 'G1', status: 'passed' }]
						}
					})
					.where(eq(schema.itemTemplate.id, template.id));
				ids.push(template.id);
			}
			return ids;
		}
		const status = async (id: string) =>
			(await db.select().from(schema.itemTemplate).where(eq(schema.itemTemplate.id, id)))[0]!
				.status;

		it('lists only templates that passed every gate', async () => {
			const w = await world(1);
			const ids = await clean(w.course.id, w.skill.id, 3);
			const [dirty] = await db
				.select()
				.from(schema.itemTemplate)
				.where(eq(schema.itemTemplate.id, ids[0]!));
			await db
				.update(schema.itemTemplate)
				.set({
					validationReport: {
						...(dirty!.validationReport as object),
						schema_version: 1,
						gates: [
							{ id: 'G1', status: 'passed' },
							{ id: 'G4', status: 'skipped' }
						]
					}
				})
				.where(eq(schema.itemTemplate.id, ids[0]!));
			expect((await listCleanTemplates(db, w.course.id)).map((t) => t.id).sort()).toEqual(
				ids.slice(1).sort()
			);
		});

		it('refuses to approve until the whole sample was looked at', async () => {
			const w = await world(1);
			const ids = await clean(w.course.id, w.skill.id, 25);
			const batch = (await startBulkReview(db, {
				courseId: w.course.id,
				userId: w.editor.id,
				random
			}))!;
			expect(batch.members).toHaveLength(25);
			expect(batch.sample).toHaveLength(3);
			expect(batch.problem).toBe('sample_open');
			const own = { courseId: w.course.id, userId: w.editor.id, batchId: batch.id };

			await expect(applyBulkReview(db, own)).rejects.toMatchObject({ code: 'sample_open' });
			const [one, two, three] = batch.sample;
			await markSampleReviewed(db, { ...own, templateId: one! });
			await markSampleReviewed(db, { ...own, templateId: two! });
			await expect(applyBulkReview(db, own)).rejects.toMatchObject({ code: 'sample_open' });
			// A template outside the sample does not count.
			const outside = ids.find((id) => !batch.sample.includes(id))!;
			await expect(markSampleReviewed(db, { ...own, templateId: outside })).rejects.toBeInstanceOf(
				BulkError
			);
			await expect(applyBulkReview(db, own)).rejects.toMatchObject({ code: 'sample_open' });
			expect(await status(outside)).toBe('validated');

			// Somebody else cannot approve the batch, and a template that changed is left alone.
			await expect(
				applyBulkReview(db, { ...own, userId: (await person('other')).id })
			).rejects.toMatchObject({ code: 'not_found' });
			await db
				.update(schema.itemTemplate)
				.set({ status: 'draft' })
				.where(eq(schema.itemTemplate.id, outside));
			await markSampleReviewed(db, { ...own, templateId: three! });
			expect(await applyBulkReview(db, own)).toMatchObject({ approved: 24, skipped: 1 });
			expect(await status(outside)).toBe('draft');
			expect(await status(batch.sample[0]!)).toBe('approved');
			await expect(applyBulkReview(db, own)).rejects.toMatchObject({ code: 'applied' });
		});

		it('is not approvable once a sampled template was rejected', async () => {
			const w = await world(1);
			const ids = await clean(w.course.id, w.skill.id, 12);
			const batch = (await startBulkReview(db, {
				courseId: w.course.id,
				userId: w.editor.id,
				random
			}))!;
			const own = { courseId: w.course.id, userId: w.editor.id, batchId: batch.id };
			for (const id of batch.sample.slice(1))
				await markSampleReviewed(db, { ...own, templateId: id });
			const rejected = await rejectSampled(db, { ...own, templateId: batch.sample[0]! });
			expect(rejected.problem).toBe('sample_failed');
			expect(await status(batch.sample[0]!)).toBe('rejected');
			await expect(applyBulkReview(db, own)).rejects.toMatchObject({ code: 'sample_failed' });
			expect(await Promise.all(ids.map(status))).not.toContain('approved');
		});

		it('has nothing to start when nothing is clean', async () => {
			const w = await world(1);
			expect(
				await startBulkReview(db, { courseId: w.course.id, userId: w.editor.id, random })
			).toBeUndefined();
		});
	});
});
