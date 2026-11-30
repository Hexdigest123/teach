import type { SkillKind, SkillStatus, TargetLevel } from '@teach/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../client';
import { skill } from '../schema';
import { LearningError } from './learning-error';

export type Skill = typeof skill.$inferSelect;

export interface NewSkill {
	courseId: string;
	slug: string;
	name: string;
	descriptionMd?: string;
	kind?: SkillKind;
	targetLevel?: TargetLevel;
	examWeight?: number;
	status?: SkillStatus;
}

export async function createSkill(db: Executor, input: NewSkill): Promise<Skill> {
	const [row] = await db
		.insert(skill)
		.values({ ...input, name: input.name.trim() })
		.returning();
	return row!;
}

export async function findSkill(db: Executor, id: string): Promise<Skill | undefined> {
	const [row] = await db.select().from(skill).where(eq(skill.id, id)).limit(1);
	return row;
}

export async function findSkillBySlug(
	db: Executor,
	courseId: string,
	slug: string
): Promise<Skill | undefined> {
	const [row] = await db
		.select()
		.from(skill)
		.where(and(eq(skill.courseId, courseId), eq(skill.slug, slug)))
		.limit(1);
	return row;
}

export async function listSkills(
	db: Executor,
	courseId: string,
	filter: { status?: SkillStatus } = {}
): Promise<Skill[]> {
	return db
		.select()
		.from(skill)
		.where(
			and(
				eq(skill.courseId, courseId),
				filter.status === undefined ? undefined : eq(skill.status, filter.status)
			)
		)
		.orderBy(asc(skill.slug));
}

export async function setSkillStatus(
	db: Executor,
	id: string,
	status: SkillStatus
): Promise<Skill | undefined> {
	const [row] = await db.update(skill).set({ status }).where(eq(skill.id, id)).returning();
	return row;
}

/** Refuses skill ids that do not exist or belong to another course. */
export async function assertSkillsInCourse(
	db: Executor,
	courseId: string,
	skillIds: readonly string[]
): Promise<void> {
	const wanted = [...new Set(skillIds)];
	if (wanted.length === 0) return;
	const rows = await db
		.select({ id: skill.id })
		.from(skill)
		.where(and(eq(skill.courseId, courseId), inArray(skill.id, wanted)));
	if (rows.length !== wanted.length) {
		throw new LearningError(
			'skill_not_in_course',
			'a skill is missing or belongs to another course'
		);
	}
}
