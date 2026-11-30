import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	createCourseWithOwner,
	findMembership,
	listCoursesOf,
	setCourseArchived,
	setExamDate,
	sourceTotals,
	updateCourseDetails
} from './queries/course-member';
import { softDeleteCourse } from './queries/course';
import { violatedConstraint } from './queries/errors';
import {
	classifySourceDocument,
	deleteSourceDocument,
	findSourceDocument,
	insertSourceDocument,
	listSourceDocuments
} from './queries/source-document';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const sha = (digit: string) => digit.repeat(64);

describe('courses, members and sources', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];
	let counter = 0;

	const newUser = async () => {
		const [row] = await db
			.insert(schema.user)
			.values({ name: 'Person', email: `member${++counter}@example.org` })
			.returning();
		return row!;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(async () => {
		await database.drop();
	});

	it('makes the creator the owner and gives the course to nobody else', async () => {
		const owner = await newUser();
		const other = await newUser();
		const created = await createCourseWithOwner(db, {
			ownerId: owner.id,
			title: '  Analysis  ',
			subject: 'Mathematics',
			examDate: '2027-02-15'
		});
		expect(created.title).toBe('Analysis');
		const mine = await findMembership(db, created.id, owner.id);
		expect(mine?.role).toBe('owner');
		expect(mine?.examDate).toBe('2027-02-15');
		expect(await findMembership(db, created.id, other.id)).toBeUndefined();
		expect((await listCoursesOf(db, other.id)).map((entry) => entry.course.id)).toEqual([]);
		expect((await listCoursesOf(db, owner.id)).map((entry) => entry.course.id)).toEqual([
			created.id
		]);
	});

	it('renames, archives, restores and sets the exam date', async () => {
		const owner = await newUser();
		const created = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Physics' });
		await updateCourseDetails(db, created.id, { title: 'Physics 2', locale: 'en' });
		await setExamDate(db, owner.id, created.id, '2027-03-01');
		expect((await findMembership(db, created.id, owner.id))?.examDate).toBe('2027-03-01');
		await setExamDate(db, owner.id, created.id, null);
		expect((await findMembership(db, created.id, owner.id))?.examDate).toBeNull();

		await setCourseArchived(db, created.id, true);
		expect(await listCoursesOf(db, owner.id)).toEqual([]);
		const archived = await listCoursesOf(db, owner.id, { archived: true });
		expect(archived.map((entry) => entry.course.title)).toEqual(['Physics 2']);
		await setCourseArchived(db, created.id, false);
		expect(await listCoursesOf(db, owner.id)).toHaveLength(1);

		await softDeleteCourse(db, created.id);
		expect(await findMembership(db, created.id, owner.id)).toBeUndefined();
	});

	it('stores a source once per course and refuses an exam without a role', async () => {
		const owner = await newUser();
		const created = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Algebra' });
		const base = {
			courseId: created.id,
			filename: 'script.pdf',
			mime: 'application/pdf',
			bytes: 10,
			storageKey: 'k',
			uploadedBy: owner.id
		};
		const first = await insertSourceDocument(db, { ...base, kind: 'lecture', sha256: sha('a') });
		expect(first.created).toBe(true);
		expect(first.document.parseStatus).toBe('uploaded');
		const again = await insertSourceDocument(db, { ...base, kind: 'sheet', sha256: sha('a') });
		expect(again.created).toBe(false);
		expect(again.document.id).toBe(first.document.id);

		const noRole = insertSourceDocument(db, { ...base, kind: 'exam', sha256: sha('b') });
		await expect(noRole).rejects.toThrow();
		try {
			await noRole;
		} catch (error) {
			expect(violatedConstraint(error)).toBe('source_document_exam_role');
		}
		const roleOnLecture = insertSourceDocument(db, {
			...base,
			kind: 'lecture',
			examRole: 'mock',
			sha256: sha('c')
		});
		await expect(roleOnLecture).rejects.toThrow();

		const exam = await insertSourceDocument(db, {
			...base,
			kind: 'exam',
			examRole: 'mock',
			bytes: 5,
			sha256: sha('d')
		});
		expect(await sourceTotals(db, created.id)).toEqual({ count: 2, bytes: 15 });
		const changed = await classifySourceDocument(
			db,
			created.id,
			exam.document.id,
			'sheet',
			'practice'
		);
		expect(changed).toMatchObject({ kind: 'sheet', examRole: null });
		expect(await listSourceDocuments(db, created.id)).toHaveLength(2);
	});

	it('finds a source only in its own course, and removes the sources with the course', async () => {
		const owner = await newUser();
		const one = await createCourseWithOwner(db, { ownerId: owner.id, title: 'One' });
		const two = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Two' });
		const { document } = await insertSourceDocument(db, {
			courseId: one.id,
			kind: 'lecture',
			filename: 'a.md',
			mime: 'text/markdown',
			bytes: 1,
			sha256: sha('e'),
			storageKey: 'k',
			uploadedBy: owner.id
		});
		expect(await findSourceDocument(db, two.id, document.id)).toBeUndefined();
		expect(await findSourceDocument(db, one.id, document.id)).toBeDefined();
		expect(await deleteSourceDocument(db, two.id, document.id)).toBeUndefined();
		await db
			.delete(schema.course)
			.where((await import('drizzle-orm')).eq(schema.course.id, one.id));
		expect(await listSourceDocuments(db, one.id)).toEqual([]);
	});
});
