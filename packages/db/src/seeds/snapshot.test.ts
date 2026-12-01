import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../testing';
import * as schema from '../schema';
import {
	approveOpenTemplates,
	exportCourseSnapshot,
	importCourseSnapshot,
	remapSnapshot,
	seedM2Course,
	shiftedId,
	suspendIncompleteSkills,
	type CourseSnapshot
} from './index';

describe('new ids for a snapshot', () => {
	it('moves an id forward in time and keeps the order of ids', () => {
		const ids = [
			'01a22f4e-c5a1-7474-a5cc-74141fe6743d',
			'01a22f4e-c5a1-740a-a796-beadc95d0bb0',
			'01a22f4e-c5a2-701a-8f46-548a99c283f8'
		].sort();
		const moved = ids.map((id) => shiftedId(id, 86_400_000));
		expect([...moved].sort()).toEqual(moved);
		expect(moved.every((id, index) => id !== ids[index])).toBe(true);
		expect(moved[0]!.slice(14)).toBe(ids[0]!.slice(14));
	});

	it('replaces every id it knows wherever it appears, and every person by the owner', () => {
		const course = '01a22ed2-aa94-72b8-941a-cf14148a69d3';
		const skill = '01a22f4e-c5a1-7474-a5cc-74141fe6743d';
		const person = '01a22d73-bc27-7ef1-b726-4c923b15af18';
		const outside = '01a20000-0000-7000-8000-000000000000';
		const snapshot = {
			format: 1,
			exportedAt: '2026-12-01T00:00:00.000Z',
			course: { id: course, title: 'BWL' },
			people: [person],
			files: [`courses/${course}/sources/abc/original.pdf`],
			tables: {
				course: [{ id: course, owner_id: person, title: 'BWL' }],
				skill: [{ id: skill, course_id: course, note: { refs: [skill, outside] } }]
			}
		} as unknown as CourseSnapshot;
		const owner = '01a30000-0000-7000-8000-000000000001';
		const { snapshot: out, ids } = remapSnapshot(snapshot, owner, Date.parse('2026-12-02'));
		const newCourse = ids.get(course)!;
		const newSkill = ids.get(skill)!;
		expect(out.course.id).toBe(newCourse);
		expect(out.tables.course[0]).toMatchObject({ id: newCourse, owner_id: owner });
		expect(out.tables.skill[0]).toMatchObject({
			id: newSkill,
			course_id: newCourse,
			note: { refs: [newSkill, outside] }
		});
		expect(out.files).toEqual([`courses/${newCourse}/sources/abc/original.pdf`]);
	});
});

describe('a course snapshot', () => {
	let database: TestDatabase;
	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(async () => {
		await database.drop();
	});

	it('loads as a copy under new ids for another owner, and leaves the original alone', async () => {
		const { db } = database;
		const [first, second] = await db
			.insert(schema.user)
			.values([
				{ name: 'First', email: 'first@example.org' },
				{ name: 'Second', email: 'second@example.org' }
			])
			.returning();
		const { course } = await seedM2Course(db, first!.id);
		const skills = await db
			.select({ id: schema.skill.id })
			.from(schema.skill)
			.where(eq(schema.skill.courseId, course.id))
			.orderBy(schema.skill.id);
		// A confusable edge goes from the smaller id to the larger; the copy must keep that.
		await db.insert(schema.skillEdge).values({
			courseId: course.id,
			fromSkillId: skills[0]!.id,
			toSkillId: skills[1]!.id,
			type: 'confusable',
			status: 'approved'
		});
		await db.insert(schema.sourceDocument).values({
			courseId: course.id,
			kind: 'lecture',
			filename: 'Kapitel 1.pdf',
			mime: 'application/pdf',
			bytes: 3,
			sha256: 'a'.repeat(64),
			storageKey: `courses/${course.id}/sources/${'a'.repeat(64)}/original.pdf`,
			uploadedBy: first!.id
		});

		const snapshot = (await exportCourseSnapshot(db, course.id))!;
		expect(snapshot.people).toEqual([first!.id]);
		expect(snapshot.tables.skill_edge).toHaveLength(1);
		const copy = await importCourseSnapshot(
			db,
			JSON.parse(JSON.stringify(snapshot)) as CourseSnapshot,
			{
				ownerId: second!.id,
				title: 'Copy'
			}
		);

		expect(copy.courseId).not.toBe(course.id);
		expect(copy.rows).toMatchObject({
			course: 1,
			skill: skills.length,
			item_template: snapshot.tables.item_template.length,
			item: snapshot.tables.item.length,
			source_document: 1
		});
		expect(copy.files).toEqual([
			{
				from: snapshot.files[0],
				to: `courses/${copy.courseId}/sources/${'a'.repeat(64)}/original.pdf`
			}
		]);
		const [stored] = await db
			.select()
			.from(schema.course)
			.where(eq(schema.course.id, copy.courseId));
		expect(stored).toMatchObject({ ownerId: second!.id, title: 'Copy' });
		const members = await db
			.select({ userId: schema.courseMember.userId, role: schema.courseMember.role })
			.from(schema.courseMember)
			.where(eq(schema.courseMember.courseId, copy.courseId));
		expect(members).toEqual([{ userId: second!.id, role: 'owner' }]);
		const [document] = await db
			.select()
			.from(schema.sourceDocument)
			.where(eq(schema.sourceDocument.courseId, copy.courseId));
		expect(document?.uploadedBy).toBe(second!.id);

		// Both courses exist side by side with their own rows.
		const original = await db
			.select({ id: schema.item.id })
			.from(schema.item)
			.where(eq(schema.item.courseId, course.id));
		const copied = await db
			.select({ id: schema.item.id })
			.from(schema.item)
			.where(eq(schema.item.courseId, copy.courseId));
		expect(copied).toHaveLength(original.length);
		expect(copied.some((row) => original.some((other) => other.id === row.id))).toBe(false);

		// Approving the open templates touches only drafts and validated ones of that course.
		await db
			.update(schema.itemTemplate)
			.set({ status: 'draft' })
			.where(eq(schema.itemTemplate.courseId, copy.courseId));
		const approved = await approveOpenTemplates(db, copy.courseId);
		expect(approved.approved).toBe(snapshot.tables.item_template.length);
		const drafts = await db
			.select({ id: schema.itemTemplate.id })
			.from(schema.itemTemplate)
			.where(
				and(eq(schema.itemTemplate.courseId, course.id), eq(schema.itemTemplate.status, 'draft'))
			);
		expect(drafts).toHaveLength(0);
	});

	it('suspends the tasks of a skill that keeps a single task to practise, and no others', async () => {
		const { db } = database;
		const [owner] = await db
			.insert(schema.user)
			.values({ name: 'Third', email: 'third@example.org' })
			.returning();
		const { course } = await seedM2Course(db, owner!.id);
		const items = await db
			.select({ id: schema.itemSkill.itemId, skillId: schema.itemSkill.skillId })
			.from(schema.itemSkill)
			.innerJoin(schema.item, eq(schema.item.id, schema.itemSkill.itemId))
			.where(and(eq(schema.item.courseId, course.id), eq(schema.itemSkill.role, 'primary')));
		const skillId = items[0]!.skillId;
		const ofSkill = items.filter((row) => row.skillId === skillId);
		expect(ofSkill.length).toBeGreaterThan(1);
		for (const row of ofSkill.slice(1)) {
			await db.update(schema.item).set({ status: 'suspended' }).where(eq(schema.item.id, row.id));
		}
		expect(await suspendIncompleteSkills(db, course.id)).toEqual({ skills: 1, items: 1 });
		const [left] = await db.select().from(schema.item).where(eq(schema.item.id, ofSkill[0]!.id));
		expect(left?.status).toBe('suspended');
		expect(await suspendIncompleteSkills(db, course.id)).toEqual({ skills: 0, items: 0 });
	});
});
