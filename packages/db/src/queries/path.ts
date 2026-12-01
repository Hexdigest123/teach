import type { PathPassKind, UnitSource } from '@teach/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../client';
import { item, itemSkill, pathPass, unit, unitSkill } from '../schema';
import { LearningError } from './learning-error';
import { assertSkillsInCourse } from './skill';

export interface UnitRow {
	id: string;
	courseId: string;
	position: number;
	title: string;
	summary: string | null;
	source: UnitSource;
	/** In path order. */
	skillIds: string[];
}

export interface NewUnit {
	title: string;
	summary?: string | null;
	/** In path order. */
	skillIds: readonly string[];
}

/** The units of a course in path order, each with its skills in path order. */
export async function listUnits(db: Executor, courseId: string): Promise<UnitRow[]> {
	const units = await db
		.select()
		.from(unit)
		.where(eq(unit.courseId, courseId))
		.orderBy(asc(unit.position));
	if (units.length === 0) return [];
	const links = await db
		.select({ unitId: unitSkill.unitId, skillId: unitSkill.skillId })
		.from(unitSkill)
		.where(
			inArray(
				unitSkill.unitId,
				units.map((row) => row.id)
			)
		)
		.orderBy(asc(unitSkill.unitId), asc(unitSkill.position));
	const skills = new Map<string, string[]>(units.map((row) => [row.id, []]));
	for (const link of links) skills.get(link.unitId)!.push(link.skillId);
	return units.map((row) => ({
		id: row.id,
		courseId: row.courseId,
		position: row.position,
		title: row.title,
		summary: row.summary,
		source: row.source,
		skillIds: skills.get(row.id)!
	}));
}

/**
 * Replaces the units of a course with the given ones, in one transaction: positions 1 to n in the
 * order given, the skills of each in the order given. Refuses a skill of another course and a skill
 * named twice (a skill is in at most one unit of its course). Passes of the learners stay.
 */
export async function replaceUnits(
	db: Executor,
	courseId: string,
	units: readonly NewUnit[],
	source: UnitSource
): Promise<UnitRow[]> {
	const all = units.flatMap((entry) => entry.skillIds);
	if (new Set(all).size !== all.length) {
		throw new LearningError('invalid', 'a skill is in more than one unit');
	}
	return db.transaction(async (tx) => {
		await assertSkillsInCourse(tx, courseId, all);
		await tx.delete(unit).where(eq(unit.courseId, courseId));
		if (units.length > 0) {
			const rows = await tx
				.insert(unit)
				.values(
					units.map((entry, index) => ({
						courseId,
						position: index + 1,
						title: entry.title.trim(),
						summary: entry.summary?.trim() || null,
						source
					}))
				)
				.returning({ id: unit.id, position: unit.position });
			const idAt = new Map(rows.map((row) => [row.position, row.id]));
			const links = units.flatMap((entry, index) =>
				entry.skillIds.map((skillId, position) => ({
					unitId: idAt.get(index + 1)!,
					skillId,
					position: position + 1
				}))
			);
			if (links.length > 0) await tx.insert(unitSkill).values(links);
		}
		return listUnits(tx, courseId);
	});
}

export interface PathPassRow {
	nodeKey: string;
	kind: PathPassKind;
	sessionId: string | null;
	passedAt: Date;
}

/** The nodes of the lesson path a learner has passed in a course. */
export async function listPathPasses(
	db: Executor,
	userId: string,
	courseId: string
): Promise<PathPassRow[]> {
	return db
		.select({
			nodeKey: pathPass.nodeKey,
			kind: pathPass.kind,
			sessionId: pathPass.sessionId,
			passedAt: pathPass.passedAt
		})
		.from(pathPass)
		.where(and(eq(pathPass.userId, userId), eq(pathPass.courseId, courseId)))
		.orderBy(asc(pathPass.passedAt), asc(pathPass.nodeKey));
}

export interface NewPathPass {
	nodeKey: string;
	kind: PathPassKind;
	sessionId: string | null;
}

/**
 * Records passes of path nodes. A node passed before keeps its first pass (a replay changes
 * nothing). Returns the keys that were new.
 */
export async function recordPathPasses(
	db: Executor,
	userId: string,
	courseId: string,
	passes: readonly NewPathPass[]
): Promise<string[]> {
	if (passes.length === 0) return [];
	const rows = await db
		.insert(pathPass)
		.values(
			passes.map((entry) => ({
				userId,
				courseId,
				nodeKey: entry.nodeKey,
				kind: entry.kind,
				sessionId: entry.sessionId
			}))
		)
		.onConflictDoNothing()
		.returning({ nodeKey: pathPass.nodeKey });
	return rows.map((row) => row.nodeKey);
}

/**
 * The skills of a course that can be learned: those that are the primary skill of at least one
 * active item. The nodes of the others are in preparation.
 */
export async function listReadySkillIds(db: Executor, courseId: string): Promise<string[]> {
	const rows = await db
		.selectDistinct({ skillId: itemSkill.skillId })
		.from(itemSkill)
		.innerJoin(item, eq(item.id, itemSkill.itemId))
		.where(
			and(eq(item.courseId, courseId), eq(item.status, 'active'), eq(itemSkill.role, 'primary'))
		)
		.orderBy(asc(itemSkill.skillId));
	return rows.map((row) => row.skillId);
}
