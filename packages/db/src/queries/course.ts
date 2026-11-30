import type { CourseStatus, Locale } from '@teach/core';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Executor } from '../client';
import { course } from '../schema';

export type Course = typeof course.$inferSelect;

export interface NewCourse {
	ownerId: string;
	title: string;
	subject?: string;
	locale?: Locale;
	/** The policy the course's learners are judged under. Defaults to version 1. */
	policyVersion?: number;
}

export async function createCourse(db: Executor, input: NewCourse): Promise<Course> {
	const [row] = await db
		.insert(course)
		.values({
			ownerId: input.ownerId,
			title: input.title.trim(),
			subject: input.subject?.trim(),
			locale: input.locale,
			policyVersion: input.policyVersion
		})
		.returning();
	return row!;
}

/** A course that has not been deleted. */
export async function findCourse(db: Executor, id: string): Promise<Course | undefined> {
	const [row] = await db
		.select()
		.from(course)
		.where(and(eq(course.id, id), isNull(course.deletedAt)))
		.limit(1);
	return row;
}

export async function listCoursesOwnedBy(db: Executor, ownerId: string): Promise<Course[]> {
	return db
		.select()
		.from(course)
		.where(and(eq(course.ownerId, ownerId), isNull(course.deletedAt)))
		.orderBy(asc(course.createdAt), asc(course.id));
}

export async function setCourseStatus(
	db: Executor,
	id: string,
	status: CourseStatus
): Promise<Course | undefined> {
	const [row] = await db.update(course).set({ status }).where(eq(course.id, id)).returning();
	return row;
}

/** Hides the course. The retention job removes it with its content after 30 days. */
export async function softDeleteCourse(db: Executor, id: string): Promise<void> {
	await db
		.update(course)
		.set({ deletedAt: new Date() })
		.where(and(eq(course.id, id), isNull(course.deletedAt)));
}
