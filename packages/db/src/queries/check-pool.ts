import type { TemplatePurpose } from '@teach/core';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { item, itemSkill, itemTemplate, misconception } from '../schema';

export interface PoolItemRow {
	itemId: string;
	skillId: string;
	answerType: string;
	expectedSeconds: number;
	/** The purpose of the item's template: probe, worked example, practice or check. */
	purpose: TemplatePurpose;
	heldout: boolean;
	source: string;
	templateId: string;
	/** How many worked steps the item has: a faded or completion step of an introduction needs two. */
	workedSteps: number;
	/** Whether the item has a reference solution: a worked example of an introduction needs one. */
	hasSolution: boolean;
}

/**
 * Every active item of the course that the task player can show (no proofs), with its primary
 * skill, the purpose of its template and whether it is held out for a mock exam. The study
 * routes decide from these which item may serve as a check, and the lesson path which lessons
 * (an introduction among them) have their material.
 */
export async function listActiveItemsWithPurpose(
	db: Executor,
	courseId: string
): Promise<PoolItemRow[]> {
	const rows = await db
		.select({
			itemId: item.id,
			skillId: itemSkill.skillId,
			answerType: item.answerType,
			expectedSeconds: item.expectedSeconds,
			purpose: itemTemplate.purpose,
			heldout: item.heldout,
			source: item.source,
			templateId: item.templateId,
			workedSteps: sql<number>`coalesce(jsonb_array_length(case when jsonb_typeof(${item.workedSteps} -> 'steps') = 'array' then ${item.workedSteps} -> 'steps' end), 0)::int`,
			hasSolution: sql<boolean>`coalesce(length(trim(${item.referenceSolutionMd})), 0) > 0`
		})
		.from(item)
		.innerJoin(itemSkill, and(eq(itemSkill.itemId, item.id), eq(itemSkill.role, 'primary')))
		.innerJoin(itemTemplate, eq(itemTemplate.id, item.templateId))
		.where(
			and(eq(item.courseId, courseId), eq(item.status, 'active'), ne(item.answerType, 'proof'))
		)
		.orderBy(asc(item.createdAt), asc(item.id));
	return rows.map((row) => ({
		...row,
		workedSteps: Number(row.workedSteps),
		hasSolution: row.hasSolution === true
	}));
}

/** The label of a misconception of the catalogue, for the feedback that matched it; undefined when there is none. */
export async function findMisconceptionLabel(
	db: Executor,
	id: string
): Promise<string | undefined> {
	const [row] = await db
		.select({ label: misconception.label })
		.from(misconception)
		.where(eq(misconception.id, id))
		.limit(1);
	return row?.label;
}

/**
 * Whether an item may serve as a check: its template has the purpose `check` and the item is not
 * held out for a mock exam. A probe, a worked example, a practice task or a held-out item is not.
 */
export async function servesAsCheck(
	db: Executor,
	item: { templateId: string; heldout: boolean }
): Promise<boolean> {
	if (item.heldout) return false;
	const [row] = await db
		.select({ purpose: itemTemplate.purpose })
		.from(itemTemplate)
		.where(eq(itemTemplate.id, item.templateId))
		.limit(1);
	return row?.purpose === 'check';
}
