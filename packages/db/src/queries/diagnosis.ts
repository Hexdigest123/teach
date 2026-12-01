import type { AnswerType, ItemSource, RequiresEdge, TemplatePurpose } from '@teach/core';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, item, itemSkill, itemTemplate, skill, studySession } from '../schema';
import type { Versioned } from '../schema';
import type { StudySession } from './study-session';

/**
 * The approved `requires` edges of a course's skill graph. The graph tables come with the
 * ingestion pipeline; until `skill_edge` exists in the database every skill stands alone.
 */
export async function listApprovedRequires(
	db: Executor,
	courseId: string
): Promise<RequiresEdge[]> {
	const present = await db.execute<{ present: string | null }>(
		sql`select to_regclass('public.skill_edge')::text as present`
	);
	if (present.rows[0]?.present == null) return [];
	const rows = await db.execute<{ from: string; to: string }>(
		sql`select from_skill_id as "from", to_skill_id as "to" from skill_edge
			where course_id = ${courseId} and type = 'requires' and status = 'approved'
			order by from_skill_id, to_skill_id`
	);
	return rows.rows.map((row) => ({ from: row.from, to: row.to }));
}

/** An active item of a course with the facts that decide where it may be used. */
export interface ItemUse {
	itemId: string;
	/** The primary skill. */
	skillId: string;
	purpose: TemplatePurpose;
	source: ItemSource;
	answerType: AnswerType;
	expectedSeconds: number | null;
	hasSolution: boolean;
	/** The template of the item, so that two worked examples can come from different ones. */
	templateId: string;
	/** The number of worked steps the item carries (0 without). */
	workedSteps: number;
}

/**
 * The active items of the approved skills of a course, each with its primary skill. Held-out items
 * belong to the mock exam and are never listed.
 */
export async function listItemUses(db: Executor, courseId: string): Promise<ItemUse[]> {
	const rows = await db
		.select({
			itemId: item.id,
			skillId: itemSkill.skillId,
			purpose: itemTemplate.purpose,
			source: item.source,
			answerType: item.answerType,
			expectedSeconds: item.expectedSeconds,
			solution: item.referenceSolutionMd,
			templateId: item.templateId,
			workedSteps: sql<number>`coalesce(jsonb_array_length(case when jsonb_typeof(${item.workedSteps} -> 'steps') = 'array' then ${item.workedSteps} -> 'steps' end), 0)::int`
		})
		.from(item)
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(skill, eq(skill.id, itemSkill.skillId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(item.status, 'active'),
				eq(item.heldout, false),
				eq(skill.status, 'approved')
			)
		)
		.orderBy(asc(item.createdAt), asc(item.id));
	return rows.map(({ solution, workedSteps, ...row }) => ({
		...row,
		workedSteps: Number(workedSteps),
		hasSolution: (solution ?? '').trim().length > 0
	}));
}

/** The items the learner has answered in any mode: used to prefer tasks they have not seen. */
export async function listAttemptedItemIds(
	db: Executor,
	userId: string,
	courseId: string
): Promise<Set<string>> {
	const rows = await db
		.selectDistinct({ itemId: attempt.itemId })
		.from(attempt)
		.where(and(eq(attempt.userId, userId), eq(attempt.courseId, courseId)));
	return new Set(rows.map((row) => row.itemId));
}

/** The newest session of a mode, open or not. */
export async function findLatestSessionOfMode(
	db: Executor,
	userId: string,
	courseId: string,
	mode: StudySession['mode'],
	options: { open?: boolean } = {}
): Promise<StudySession | undefined> {
	const rows = await db
		.select()
		.from(studySession)
		.where(
			and(
				eq(studySession.userId, userId),
				eq(studySession.courseId, courseId),
				eq(studySession.mode, mode),
				options.open ? sql`${studySession.endedAt} is null` : undefined
			)
		)
		.orderBy(sql`${studySession.startedAt} desc`, sql`${studySession.id} desc`)
		.limit(1);
	return rows[0];
}

/** Replaces the plan of a session: the diagnosis writes what it asked and why it stopped. */
export async function setSessionPlan(db: Executor, id: string, plan: Versioned): Promise<void> {
	await db.update(studySession).set({ plan }).where(eq(studySession.id, id));
}
