import { matchUnits, type PathPassKind, type UnitSource } from '@teach/core';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { item, itemSkill, pathPass, unit, unitSkill, xpEvent } from '../schema';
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

/** A unit the path showed without storing it: `deriveUnits`' grouping, ids `derived-<skillId>`. */
export interface DerivedUnitRef {
	id: string;
	skillIds: readonly string[];
}

/** Positions of kept units while the others take their places; above any real position. */
const PARKED_POSITION = 1_000_000;

/**
 * Replaces the units of a course with the given ones, in one transaction: positions 1 to n in the
 * order given, the skills of each in the order given. Refuses a skill of another course and a skill
 * named twice: a skill is in at most one unit of its course, which only this function writes.
 *
 * A regrouping keeps the unit ids (`matchUnits`): each new unit continues the stored unit it
 * shares the most skills with, updated in place, so the passes of its chest and review
 * (`unit:<id>:chest|review`) stay with it. Stored units nobody continues go. When the course had
 * no stored units, the path showed the units `deriveUnits` made (`derived`, as `loadPath` derives
 * them); the passes of their chests and reviews are moved to the new units they match, unless the
 * learner has a pass under the new key already. Passes of skill nodes need nothing: their keys
 * name the skill.
 */
export async function replaceUnits(
	db: Executor,
	courseId: string,
	units: readonly NewUnit[],
	source: UnitSource,
	derived: readonly DerivedUnitRef[] = []
): Promise<UnitRow[]> {
	const all = units.flatMap((entry) => entry.skillIds);
	if (new Set(all).size !== all.length) {
		throw new LearningError('invalid', 'a skill is in more than one unit');
	}
	return db.transaction(async (tx) => {
		await assertSkillsInCourse(tx, courseId, all);
		// Two regroupings of one course run one after the other.
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`units:${courseId}`}))`);
		const stored = await listUnits(tx, courseId);
		const kept = matchUnits(stored, units);
		const keptIds = new Set(kept.filter((id): id is string => id !== null));
		const gone = stored.filter((row) => !keptIds.has(row.id)).map((row) => row.id);
		if (gone.length > 0) await tx.delete(unit).where(inArray(unit.id, gone));
		if (stored.length > 0) {
			await tx.delete(unitSkill).where(
				inArray(
					unitSkill.unitId,
					stored.map((row) => row.id)
				)
			);
		}
		// Kept units leave the positions free first: (course, position) is unique at every step.
		for (const id of keptIds) {
			await tx
				.update(unit)
				.set({ position: sql`${unit.position} + ${PARKED_POSITION}` })
				.where(eq(unit.id, id));
		}
		const ids: string[] = [];
		for (const [index, entry] of units.entries()) {
			const values = {
				position: index + 1,
				title: entry.title.trim(),
				summary: entry.summary?.trim() || null,
				source
			};
			const id = kept[index];
			if (id !== null && id !== undefined) {
				await tx.update(unit).set(values).where(eq(unit.id, id));
				ids.push(id);
			} else {
				const [row] = await tx
					.insert(unit)
					.values({ courseId, ...values })
					.returning({ id: unit.id });
				ids.push(row!.id);
			}
		}
		const links = units.flatMap((entry, index) =>
			entry.skillIds.map((skillId, position) => ({
				unitId: ids[index]!,
				skillId,
				position: position + 1
			}))
		);
		if (links.length > 0) await tx.insert(unitSkill).values(links);
		if (stored.length === 0 && derived.length > 0) {
			const moved = matchUnits(derived, units);
			for (const [index, from] of moved.entries()) {
				if (from === null) continue;
				for (const kind of ['chest', 'review'] as const) {
					await movePasses(tx, courseId, `unit:${from}:${kind}`, `unit:${ids[index]}:${kind}`);
				}
			}
		}
		return listUnits(tx, courseId);
	});
}

/**
 * Moves the passes of a node to another key, for every learner who has none under it yet. The XP
 * a chest paid (`chest:<node key>`) moves with it, so that neither opening it nor a rebuild of the
 * game pays it again.
 */
async function movePasses(tx: Executor, courseId: string, from: string, to: string) {
	await tx.execute(sql`
		update ${xpEvent} set source_key = ${`chest:${to}`}
		where ${xpEvent.kind} = 'chest' and ${xpEvent.courseId} = ${courseId}
			and ${xpEvent.sourceKey} = ${`chest:${from}`}
			and exists (
				select 1 from ${pathPass} as pass
				where pass.user_id = ${xpEvent.userId} and pass.course_id = ${courseId}
					and pass.node_key = ${from}
			)
			and not exists (
				select 1 from ${pathPass} as pass
				where pass.user_id = ${xpEvent.userId} and pass.course_id = ${courseId}
					and pass.node_key = ${to}
			)
	`);
	await tx.execute(sql`
		update ${pathPass} set node_key = ${to}
		where ${pathPass.courseId} = ${courseId} and ${pathPass.nodeKey} = ${from}
			and not exists (
				select 1 from ${pathPass} as other
				where other.user_id = ${pathPass.userId} and other.course_id = ${courseId}
					and other.node_key = ${to}
			)
	`);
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
