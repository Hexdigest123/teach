import type { CourseMemberRole, CourseStatus, Locale } from '@teach/core';
import { and, asc, count, desc, eq, isNull, sql, sum } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import { course, courseMember, enrollment, sourceDocument, type EnrollmentAccent } from '../schema';
import type { Course } from './course';

/** A person's place in a course: the course, their role and their own settings for it. */
export interface Membership {
	course: Course;
	role: CourseMemberRole;
	examDate: string | null;
	/** The colour the person gave the course: identity only. Blue until they choose one. */
	accent: EnrollmentAccent;
}

export interface NewOwnedCourse {
	ownerId: string;
	title: string;
	subject?: string;
	locale?: Locale;
	/** `YYYY-MM-DD`, or null for no exam date. */
	examDate?: string | null;
}

/** Creates a course with its owner as the first member, and the owner's enrolment. */
export async function createCourseWithOwner(db: Db, input: NewOwnedCourse): Promise<Course> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.insert(course)
			.values({
				ownerId: input.ownerId,
				title: input.title.trim(),
				subject: input.subject?.trim(),
				locale: input.locale
			})
			.returning();
		await tx
			.insert(courseMember)
			.values({ courseId: row!.id, userId: input.ownerId, role: 'owner' });
		await tx
			.insert(enrollment)
			.values({ courseId: row!.id, userId: input.ownerId, examDate: input.examDate ?? null });
		return row!;
	});
}

/**
 * The course as seen by one person: only when they are a member and the course has not been
 * deleted. A course of someone else and a course that does not exist look the same.
 */
export async function findMembership(
	db: Executor,
	courseId: string,
	userId: string
): Promise<Membership | undefined> {
	const [row] = await db
		.select({
			course,
			role: courseMember.role,
			examDate: enrollment.examDate,
			accent: enrollment.accent
		})
		.from(courseMember)
		.innerJoin(course, eq(course.id, courseMember.courseId))
		.leftJoin(
			enrollment,
			and(eq(enrollment.courseId, courseMember.courseId), eq(enrollment.userId, userId))
		)
		.where(
			and(
				eq(courseMember.courseId, courseId),
				eq(courseMember.userId, userId),
				isNull(course.deletedAt)
			)
		)
		.limit(1);
	return row === undefined
		? undefined
		: { ...row, examDate: row.examDate ?? null, accent: row.accent ?? 'blue' };
}

export interface CourseListEntry extends Membership {
	sourceCount: number;
}

/** The courses a person belongs to, newest first, with the number of their sources. */
export async function listCoursesOf(
	db: Executor,
	userId: string,
	options: { archived?: boolean } = {}
): Promise<CourseListEntry[]> {
	const sources = db
		.select({ courseId: sourceDocument.courseId, n: count().as('n') })
		.from(sourceDocument)
		.groupBy(sourceDocument.courseId)
		.as('sources');
	const archived = eq(course.status, 'archived');
	const rows = await db
		.select({
			course,
			role: courseMember.role,
			examDate: enrollment.examDate,
			accent: enrollment.accent,
			sourceCount: sql<number>`coalesce(${sources.n}, 0)`.mapWith(Number)
		})
		.from(courseMember)
		.innerJoin(course, eq(course.id, courseMember.courseId))
		.leftJoin(
			enrollment,
			and(eq(enrollment.courseId, courseMember.courseId), eq(enrollment.userId, userId))
		)
		.leftJoin(sources, eq(sources.courseId, course.id))
		.where(
			and(
				eq(courseMember.userId, userId),
				isNull(course.deletedAt),
				options.archived === true ? archived : sql`${course.status} <> 'archived'`
			)
		)
		.orderBy(desc(course.createdAt), asc(course.id));
	return rows.map((row) => ({
		...row,
		examDate: row.examDate ?? null,
		accent: row.accent ?? 'blue'
	}));
}

export interface CourseChanges {
	title?: string;
	subject?: string;
	locale?: Locale;
}

export async function updateCourseDetails(
	db: Executor,
	courseId: string,
	changes: CourseChanges
): Promise<Course | undefined> {
	const values: CourseChanges = {};
	if (changes.title !== undefined) values.title = changes.title.trim();
	if (changes.subject !== undefined) values.subject = changes.subject.trim();
	if (changes.locale !== undefined) values.locale = changes.locale;
	if (Object.keys(values).length === 0) return undefined;
	const [row] = await db
		.update(course)
		.set(values)
		.where(and(eq(course.id, courseId), isNull(course.deletedAt)))
		.returning();
	return row;
}

/** Archives a course, or takes it out of the archive: it goes back to `draft`. */
export async function setCourseArchived(
	db: Executor,
	courseId: string,
	archived: boolean
): Promise<Course | undefined> {
	const status: CourseStatus = archived ? 'archived' : 'draft';
	const [row] = await db
		.update(course)
		.set({ status })
		.where(and(eq(course.id, courseId), isNull(course.deletedAt)))
		.returning();
	return row;
}

/** Sets or clears the exam date of one person's enrolment. */
export async function setExamDate(
	db: Executor,
	userId: string,
	courseId: string,
	examDate: string | null
): Promise<void> {
	await db
		.insert(enrollment)
		.values({ userId, courseId, examDate })
		.onConflictDoUpdate({ target: [enrollment.userId, enrollment.courseId], set: { examDate } });
}

export interface SourceTotals {
	count: number;
	bytes: number;
}

export async function sourceTotals(db: Executor, courseId: string): Promise<SourceTotals> {
	const [row] = await db
		.select({ count: count(), bytes: sum(sourceDocument.bytes).mapWith(Number) })
		.from(sourceDocument)
		.where(eq(sourceDocument.courseId, courseId));
	return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
}

/** Adds a person to a course in a role, or changes their role when they already belong to it. */
export async function addCourseMember(
	db: Executor,
	courseId: string,
	userId: string,
	role: CourseMemberRole
): Promise<void> {
	await db
		.insert(courseMember)
		.values({ courseId, userId, role })
		.onConflictDoUpdate({ target: [courseMember.courseId, courseMember.userId], set: { role } });
}
