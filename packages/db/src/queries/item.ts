import {
	toClientItem,
	type AnswerType,
	type CheckerSpec,
	type ClientItem,
	type ItemChoices,
	type ItemSource,
	type ItemStatus,
	type ItemTests,
	type ServerItem,
	type VersionedJson
} from '@teach/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Executor } from '../client';
import { item, itemSkill } from '../schema';
import {
	assertOnePrimary,
	findItemTemplate,
	listTemplateSkills,
	type SkillLink
} from './item-template';
import { LearningError } from './learning-error';
import { assertSkillsInCourse } from './skill';

export type ItemRow = typeof item.$inferSelect;

export interface NewItem {
	templateId: string;
	variantKey: string;
	/** Defaults to the answer type of the template. */
	answerType?: AnswerType;
	promptMd: string;
	params?: VersionedJson;
	expected?: VersionedJson | null;
	checkerSpec: CheckerSpec;
	referenceSolutionMd?: string | null;
	hints?: VersionedJson | null;
	workedSteps?: VersionedJson | null;
	choices?: ItemChoices | null;
	tests?: ItemTests | null;
	/** Defaults to the template's estimate. */
	expectedSeconds?: number;
	source?: ItemSource;
	sourceTaskId?: string;
	heldout?: boolean;
	status?: ItemStatus;
	/** Defaults to the skills of the template. */
	skills?: SkillLink[];
}

/**
 * Creates an item from a template: the item stores its own prompt, key and checker, so that
 * editing the template later never changes what an attempt was judged against. It belongs to the
 * template's course; the database refuses any other.
 */
export async function createItem(db: Executor, input: NewItem): Promise<ServerItem> {
	return db.transaction(async (tx) => {
		const template = await findItemTemplate(tx, input.templateId);
		if (!template) throw new LearningError('not_found', 'template not found');

		let skills = input.skills;
		if (skills === undefined) {
			skills = await listTemplateSkills(tx, template.id);
		}
		assertOnePrimary(skills);
		await assertSkillsInCourse(
			tx,
			template.courseId,
			skills.map((link) => link.skillId)
		);

		const columns = { ...input };
		delete columns.skills;
		const [row] = await tx
			.insert(item)
			.values({
				...columns,
				courseId: template.courseId,
				answerType: input.answerType ?? template.answerType,
				expectedSeconds: input.expectedSeconds ?? template.expectedSeconds
			})
			.returning();
		if (skills.length > 0) {
			await tx.insert(itemSkill).values(skills.map((link) => ({ itemId: row!.id, ...link })));
		}
		return toServerItem(
			row!,
			skills.map((link) => link.skillId)
		);
	});
}

/** Builds the server item from a row of `item` and the ids of its skills. */
export function toServerItem(row: ItemRow, skillIds: string[]): ServerItem {
	return {
		visibility: 'server',
		id: row.id,
		courseId: row.courseId,
		templateId: row.templateId,
		variantKey: row.variantKey,
		answerType: row.answerType,
		promptMd: row.promptMd,
		choices: row.choices,
		tests: row.tests,
		key: {
			expected: row.expected,
			checkerSpec: row.checkerSpec,
			hints: row.hints,
			referenceSolutionMd: row.referenceSolutionMd,
			workedSteps: row.workedSteps,
			params: row.params,
			hiddenTests: Array.isArray(row.tests?.hidden) ? row.tests.hidden : []
		},
		source: row.source,
		sourceTaskId: row.sourceTaskId,
		heldout: row.heldout,
		status: row.status,
		expectedSeconds: row.expectedSeconds,
		skillIds
	};
}

async function skillIdsOf(db: Executor, itemIds: string[]): Promise<Map<string, string[]>> {
	const byItem = new Map<string, string[]>();
	if (itemIds.length === 0) return byItem;
	const rows = await db
		.select({ itemId: itemSkill.itemId, skillId: itemSkill.skillId })
		.from(itemSkill)
		.where(inArray(itemSkill.itemId, itemIds))
		.orderBy(asc(itemSkill.role), asc(itemSkill.skillId));
	for (const row of rows) byItem.set(row.itemId, [...(byItem.get(row.itemId) ?? []), row.skillId]);
	return byItem;
}

/** The whole item, key material included. For the server and the worker; never for a browser. */
export async function findServerItem(db: Executor, id: string): Promise<ServerItem | undefined> {
	const [row] = await db.select().from(item).where(eq(item.id, id)).limit(1);
	if (!row) return undefined;
	return toServerItem(row, (await skillIdsOf(db, [id])).get(id) ?? []);
}

/** What a browser may see before a verdict exists. */
export async function findClientItem(db: Executor, id: string): Promise<ClientItem | undefined> {
	const found = await findServerItem(db, id);
	return found && toClientItem(found);
}

export interface ItemFilter {
	status?: ItemStatus;
	templateId?: string;
	/** Held-out items (the tasks of mock exams) are left out unless asked for. */
	includeHeldout?: boolean;
}

export async function listServerItems(
	db: Executor,
	courseId: string,
	filter: ItemFilter = {}
): Promise<ServerItem[]> {
	const rows = await db
		.select()
		.from(item)
		.where(
			and(
				eq(item.courseId, courseId),
				filter.includeHeldout === true ? undefined : eq(item.heldout, false),
				filter.status === undefined ? undefined : eq(item.status, filter.status),
				filter.templateId === undefined ? undefined : eq(item.templateId, filter.templateId)
			)
		)
		.orderBy(asc(item.createdAt), asc(item.id));
	const skills = await skillIdsOf(
		db,
		rows.map((row) => row.id)
	);
	return rows.map((row) => toServerItem(row, skills.get(row.id) ?? []));
}

export async function setItemStatus(db: Executor, id: string, status: ItemStatus): Promise<void> {
	await db.update(item).set({ status }).where(eq(item.id, id));
}

/** Replaces the skills of an item. */
export async function setItemSkills(
	db: Executor,
	itemId: string,
	skills: SkillLink[]
): Promise<void> {
	assertOnePrimary(skills);
	await db.transaction(async (tx) => {
		const [row] = await tx
			.select({ courseId: item.courseId })
			.from(item)
			.where(eq(item.id, itemId))
			.limit(1);
		if (!row) throw new LearningError('not_found', 'item not found');
		await assertSkillsInCourse(
			tx,
			row.courseId,
			skills.map((link) => link.skillId)
		);
		await tx.delete(itemSkill).where(eq(itemSkill.itemId, itemId));
		if (skills.length > 0) {
			await tx.insert(itemSkill).values(skills.map((link) => ({ itemId, ...link })));
		}
	});
}
