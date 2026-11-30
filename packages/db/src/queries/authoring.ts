import type {
	AnswerType,
	CheckerSpec,
	ItemChoices,
	ItemStatus,
	ItemTests,
	SkillKind,
	SkillStatus,
	TargetLevel,
	TemplatePurpose,
	TemplateStatus,
	ValidationReport,
	VersionedJson
} from '@teach/core';
import { and, asc, count, desc, eq, ilike, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { Executor } from '../client';
import { attempt, item, itemSkill, itemTemplate, skill, templateSkill } from '../schema';
import { LearningError } from './learning-error';
import { assertOnePrimary, type ItemTemplate, type SkillLink } from './item-template';
import { assertSkillsInCourse, type Skill } from './skill';
import { containsPattern } from './search';
import { placePage, type TablePage, type TableRequest } from './table';

/**
 * What the authoring screens need beyond the plain queries: tables for skills, templates and
 * items; changes that reset what a change invalidates; the validation report of a template and
 * the approval that depends on it.
 */

const direction = (request: { direction?: 'asc' | 'desc' }, fallback: 'asc' | 'desc') =>
	(request.direction ?? fallback) === 'asc' ? asc : desc;

/** The first characters of a text, for a table cell. */
const excerpt = (column: SQL | AnyPgColumn, length = 160) =>
	sql<string>`left(${column}, ${length})`;

// Skills

export const skillSorts = ['slug', 'name', 'kind', 'status', 'examWeight', 'templates'] as const;
export type SkillSort = (typeof skillSorts)[number];

export interface SkillTableFilter extends TableRequest<SkillSort> {
	status?: SkillStatus;
	kind?: SkillKind;
}

export interface SkillRow {
	id: string;
	slug: string;
	name: string;
	kind: SkillKind;
	status: SkillStatus;
	targetLevel: TargetLevel;
	examWeight: number;
	templates: number;
	items: number;
}

export async function querySkillTable(
	db: Executor,
	courseId: string,
	filter: SkillTableFilter
): Promise<TablePage<SkillRow>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		eq(skill.courseId, courseId),
		filter.status === undefined ? undefined : eq(skill.status, filter.status),
		filter.kind === undefined ? undefined : eq(skill.kind, filter.kind),
		search === ''
			? undefined
			: or(ilike(skill.name, containsPattern(search)), ilike(skill.slug, containsPattern(search)))
	);
	const [counted] = await db.select({ total: count() }).from(skill).where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);
	const order = direction(filter, 'asc');

	const templates = sql<number>`(select count(*)::int from template_skill ts where ts.skill_id = skill.id)`;
	const items = sql<number>`(select count(*)::int from item_skill isk where isk.skill_id = skill.id)`;
	const orderBy: SQL[] = (() => {
		switch (filter.sort) {
			case 'name':
				return [order(sql`lower(${skill.name})`)];
			case 'kind':
				return [order(skill.kind)];
			case 'status':
				return [order(skill.status)];
			case 'examWeight':
				return [order(skill.examWeight)];
			case 'templates':
				return [order(templates)];
			default:
				return [order(skill.slug)];
		}
	})();
	const rows = await db
		.select({
			id: skill.id,
			slug: skill.slug,
			name: skill.name,
			kind: skill.kind,
			status: skill.status,
			targetLevel: skill.targetLevel,
			examWeight: skill.examWeight,
			templates,
			items
		})
		.from(skill)
		.where(where)
		.orderBy(...orderBy, asc(skill.id))
		.limit(pageSize)
		.offset(offset);
	return { items: rows, total, page, pageSize };
}

export interface SkillChanges {
	slug?: string;
	name?: string;
	descriptionMd?: string;
	kind?: SkillKind;
	targetLevel?: TargetLevel;
	examWeight?: number;
	status?: SkillStatus;
}

export async function updateSkill(
	db: Executor,
	id: string,
	changes: SkillChanges
): Promise<Skill | undefined> {
	const values = {
		...changes,
		...(changes.name === undefined ? {} : { name: changes.name.trim() })
	};
	const [row] = await db.update(skill).set(values).where(eq(skill.id, id)).returning();
	return row;
}

// Templates

export const templateSorts = [
	'prompt',
	'status',
	'answerType',
	'purpose',
	'skill',
	'updatedAt'
] as const;
export type TemplateSort = (typeof templateSorts)[number];

export interface TemplateTableFilter extends TableRequest<TemplateSort> {
	status?: TemplateStatus;
	answerType?: AnswerType;
}

export interface TemplateRow {
	id: string;
	prompt: string;
	status: TemplateStatus;
	answerType: AnswerType;
	purpose: TemplatePurpose;
	skill: string | null;
	/** `passed`, `failed` or `error` of the last run; null when the gates have not run. */
	report: string | null;
	updatedAt: Date;
}

/** Parameterised templates only: the template of a hand-written item has no generator. */
const isParameterised = isNotNull(itemTemplate.generatorCode);

export async function queryTemplateTable(
	db: Executor,
	courseId: string,
	filter: TemplateTableFilter
): Promise<TablePage<TemplateRow>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		eq(itemTemplate.courseId, courseId),
		isParameterised,
		filter.status === undefined ? undefined : eq(itemTemplate.status, filter.status),
		filter.answerType === undefined ? undefined : eq(itemTemplate.answerType, filter.answerType),
		search === '' ? undefined : ilike(itemTemplate.promptTemplateMd, containsPattern(search))
	);
	const [counted] = await db.select({ total: count() }).from(itemTemplate).where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);
	const order = direction(
		filter,
		filter.sort === 'updatedAt' || filter.sort === undefined ? 'desc' : 'asc'
	);

	const primarySkill = sql<
		string | null
	>`(select s.name from template_skill ts join skill s on s.id = ts.skill_id where ts.template_id = item_template.id and ts.role = 'primary' limit 1)`;
	const orderBy: SQL[] = (() => {
		switch (filter.sort) {
			case 'prompt':
				return [order(sql`lower(${itemTemplate.promptTemplateMd})`)];
			case 'status':
				return [order(itemTemplate.status)];
			case 'answerType':
				return [order(itemTemplate.answerType)];
			case 'purpose':
				return [order(itemTemplate.purpose)];
			case 'skill':
				return [order(sql`lower(${primarySkill})`)];
			default:
				return [order(itemTemplate.updatedAt)];
		}
	})();
	const rows = await db
		.select({
			id: itemTemplate.id,
			prompt: excerpt(itemTemplate.promptTemplateMd),
			status: itemTemplate.status,
			answerType: itemTemplate.answerType,
			purpose: itemTemplate.purpose,
			skill: primarySkill,
			report: sql<string | null>`${itemTemplate.validationReport} ->> 'overall'`,
			updatedAt: itemTemplate.updatedAt
		})
		.from(itemTemplate)
		.where(where)
		.orderBy(...orderBy, desc(itemTemplate.id))
		.limit(pageSize)
		.offset(offset);
	return { items: rows, total, page, pageSize };
}

export interface TemplateChanges {
	answerType?: AnswerType;
	purpose?: TemplatePurpose;
	targetLevel?: TargetLevel;
	promptTemplateMd?: string;
	paramSchema?: VersionedJson | null;
	generatorCode?: string | null;
	solverCode?: string | null;
	checkerSpec?: CheckerSpec | null;
	distractors?: VersionedJson | null;
	rubric?: VersionedJson | null;
	hints?: VersionedJson | null;
	expectedSeconds?: number;
}

/**
 * Edits a template. An edit makes it a draft again and drops the report, because the report
 * described the text before the change; the gates have to run again. Items that were made from
 * the template keep what they have. A run that started before the edit cannot store its report
 * (see `saveValidationReport`).
 */
export async function updateItemTemplate(
	db: Executor,
	id: string,
	changes: TemplateChanges,
	skills?: SkillLink[]
): Promise<ItemTemplate> {
	if (skills !== undefined) assertOnePrimary(skills);
	return db.transaction(async (tx) => {
		const [current] = await tx
			.select({ courseId: itemTemplate.courseId })
			.from(itemTemplate)
			.where(eq(itemTemplate.id, id))
			.limit(1);
		if (!current) throw new LearningError('not_found', 'template not found');
		if (skills !== undefined) {
			await assertSkillsInCourse(
				tx,
				current.courseId,
				skills.map((link) => link.skillId)
			);
		}
		const [row] = await tx
			.update(itemTemplate)
			.set({
				...changes,
				status: 'draft',
				validationReport: null,
				// Always a new moment, so that a run in flight sees that the text changed.
				updatedAt: sql`clock_timestamp()`
			})
			.where(eq(itemTemplate.id, id))
			.returning();
		if (skills !== undefined) {
			await tx.delete(templateSkill).where(eq(templateSkill.templateId, id));
			if (skills.length > 0) {
				await tx.insert(templateSkill).values(skills.map((link) => ({ templateId: id, ...link })));
			}
		}
		return row!;
	});
}

/**
 * Stores the report of a run and the status it leads to (`null` leaves the status). It does
 * nothing, and says so, when the template was changed after the run began: `updatedAt` is the
 * value that the run read.
 */
export async function saveValidationReport(
	db: Executor,
	id: string,
	report: ValidationReport,
	status: Extract<TemplateStatus, 'validated' | 'rejected'> | null,
	updatedAt: Date
): Promise<boolean> {
	const rows = await db
		.update(itemTemplate)
		.set({
			validationReport: report,
			...(status === null ? {} : { status }),
			updatedAt: sql`clock_timestamp()`
		})
		.where(
			and(
				eq(itemTemplate.id, id),
				// The database keeps microseconds and a Date milliseconds.
				sql`date_trunc('milliseconds', ${itemTemplate.updatedAt}) = ${updatedAt}`
			)
		)
		.returning({ id: itemTemplate.id });
	return rows.length > 0;
}

export type TemplateReview = 'approve' | 'reject' | 'retire';

const reviewTransitions: Record<TemplateReview, { from: TemplateStatus[]; to: TemplateStatus }> = {
	approve: { from: ['validated'], to: 'approved' },
	reject: { from: ['draft', 'validated', 'approved'], to: 'rejected' },
	retire: { from: ['draft', 'validated', 'rejected', 'approved', 'suspended'], to: 'retired' }
};

/**
 * The review of a template. Approval needs the status `validated`, which only a run of the
 * gates that passed can set, so a template cannot be approved without passing them. Returns
 * undefined when the template is not in a status the action starts from.
 */
export async function reviewTemplate(
	db: Executor,
	id: string,
	action: TemplateReview
): Promise<ItemTemplate | undefined> {
	const { from, to } = reviewTransitions[action];
	const [row] = await db
		.update(itemTemplate)
		.set({ status: to })
		.where(
			and(
				eq(itemTemplate.id, id),
				sql`${itemTemplate.status} in (${sql.join(
					from.map((status) => sql`${status}`),
					sql`, `
				)})`
			)
		)
		.returning();
	return row;
}

// Hand-written items

export const itemSorts = ['prompt', 'status', 'answerType', 'skill', 'updatedAt'] as const;
export type ItemSort = (typeof itemSorts)[number];

export interface ItemTableFilter extends TableRequest<ItemSort> {
	status?: ItemStatus;
	answerType?: AnswerType;
}

export interface ItemTableRow {
	id: string;
	prompt: string;
	status: ItemStatus;
	answerType: AnswerType;
	skill: string | null;
	updatedAt: Date;
}

export async function queryItemTable(
	db: Executor,
	courseId: string,
	filter: ItemTableFilter
): Promise<TablePage<ItemTableRow>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		eq(item.courseId, courseId),
		eq(item.source, 'manual'),
		filter.status === undefined ? undefined : eq(item.status, filter.status),
		filter.answerType === undefined ? undefined : eq(item.answerType, filter.answerType),
		search === '' ? undefined : ilike(item.promptMd, containsPattern(search))
	);
	const [counted] = await db.select({ total: count() }).from(item).where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);
	const order = direction(
		filter,
		filter.sort === 'updatedAt' || filter.sort === undefined ? 'desc' : 'asc'
	);
	const primarySkill = sql<
		string | null
	>`(select s.name from item_skill isk join skill s on s.id = isk.skill_id where isk.item_id = item.id and isk.role = 'primary' limit 1)`;
	const orderBy: SQL[] = (() => {
		switch (filter.sort) {
			case 'prompt':
				return [order(sql`lower(${item.promptMd})`)];
			case 'status':
				return [order(item.status)];
			case 'answerType':
				return [order(item.answerType)];
			case 'skill':
				return [order(sql`lower(${primarySkill})`)];
			default:
				return [order(item.updatedAt)];
		}
	})();
	const rows = await db
		.select({
			id: item.id,
			prompt: excerpt(item.promptMd),
			status: item.status,
			answerType: item.answerType,
			skill: primarySkill,
			updatedAt: item.updatedAt
		})
		.from(item)
		.where(where)
		.orderBy(...orderBy, desc(item.id))
		.limit(pageSize)
		.offset(offset);
	return { items: rows, total, page, pageSize };
}

export interface ManualItemInput {
	courseId: string;
	answerType: AnswerType;
	purpose?: TemplatePurpose;
	targetLevel?: TargetLevel;
	promptMd: string;
	expected?: VersionedJson | null;
	checkerSpec: CheckerSpec;
	referenceSolutionMd?: string | null;
	hints?: VersionedJson | null;
	choices?: ItemChoices | null;
	tests?: ItemTests | null;
	expectedSeconds?: number;
	skills?: SkillLink[];
}

export interface ManualItemChanges {
	answerType?: AnswerType;
	promptMd?: string;
	expected?: VersionedJson | null;
	checkerSpec?: CheckerSpec;
	referenceSolutionMd?: string | null;
	hints?: VersionedJson | null;
	choices?: ItemChoices | null;
	tests?: ItemTests | null;
	expectedSeconds?: number;
}

/**
 * A hand-written item. Every item belongs to a template, so it gets one of its own that holds
 * the prompt and the checker and has no generator; it is not listed among the templates, and
 * it is never run through the gates. The item starts as a draft.
 */
export async function createManualItem(
	db: Executor,
	input: ManualItemInput
): Promise<{ itemId: string; templateId: string }> {
	const skills = input.skills ?? [];
	assertOnePrimary(skills);
	return db.transaction(async (tx) => {
		await assertSkillsInCourse(
			tx,
			input.courseId,
			skills.map((link) => link.skillId)
		);
		const [template] = await tx
			.insert(itemTemplate)
			.values({
				courseId: input.courseId,
				answerType: input.answerType,
				purpose: input.purpose ?? 'check',
				targetLevel: input.targetLevel ?? 'apply',
				promptTemplateMd: input.promptMd,
				checkerSpec: input.checkerSpec,
				expectedSeconds: input.expectedSeconds ?? 120,
				status: 'approved',
				createdBy: 'user'
			})
			.returning({ id: itemTemplate.id });
		const [row] = await tx
			.insert(item)
			.values({
				templateId: template!.id,
				courseId: input.courseId,
				variantKey: 'manual',
				answerType: input.answerType,
				promptMd: input.promptMd,
				expected: input.expected ?? null,
				checkerSpec: input.checkerSpec,
				referenceSolutionMd: input.referenceSolutionMd ?? null,
				hints: input.hints ?? null,
				choices: input.choices ?? null,
				tests: input.tests ?? null,
				expectedSeconds: input.expectedSeconds ?? 120,
				source: 'manual',
				status: 'draft'
			})
			.returning({ id: item.id });
		if (skills.length > 0) {
			await tx
				.insert(templateSkill)
				.values(skills.map((link) => ({ templateId: template!.id, ...link })));
			await tx.insert(itemSkill).values(skills.map((link) => ({ itemId: row!.id, ...link })));
		}
		return { itemId: row!.id, templateId: template!.id };
	});
}

/**
 * Edits a hand-written item and makes it a draft again. An item that has been answered keeps
 * what it said, because the attempts were judged against it: it is refused (`has_attempts`),
 * and the way on is to retire it and write a new one.
 */
export async function updateManualItem(
	db: Executor,
	itemId: string,
	changes: ManualItemChanges,
	skills?: SkillLink[]
): Promise<void> {
	if (skills !== undefined) assertOnePrimary(skills);
	await db.transaction(async (tx) => {
		const [current] = await tx
			.select({ courseId: item.courseId, templateId: item.templateId, source: item.source })
			.from(item)
			.where(eq(item.id, itemId))
			.limit(1);
		if (!current || current.source !== 'manual')
			throw new LearningError('not_found', 'item not found');
		const [answered] = await tx
			.select({ n: count() })
			.from(attempt)
			.where(eq(attempt.itemId, itemId));
		if ((answered?.n ?? 0) > 0)
			throw new LearningError('has_attempts', 'the item has been answered');
		if (skills !== undefined) {
			await assertSkillsInCourse(
				tx,
				current.courseId,
				skills.map((link) => link.skillId)
			);
		}
		await tx
			.update(item)
			.set({ ...changes, status: 'draft' })
			.where(eq(item.id, itemId));
		await tx
			.update(itemTemplate)
			.set({
				...(changes.answerType === undefined ? {} : { answerType: changes.answerType }),
				...(changes.promptMd === undefined ? {} : { promptTemplateMd: changes.promptMd }),
				...(changes.checkerSpec === undefined ? {} : { checkerSpec: changes.checkerSpec }),
				...(changes.expectedSeconds === undefined
					? {}
					: { expectedSeconds: changes.expectedSeconds })
			})
			.where(eq(itemTemplate.id, current.templateId));
		if (skills !== undefined) {
			await tx.delete(itemSkill).where(eq(itemSkill.itemId, itemId));
			await tx.delete(templateSkill).where(eq(templateSkill.templateId, current.templateId));
			if (skills.length > 0) {
				await tx.insert(itemSkill).values(skills.map((link) => ({ itemId, ...link })));
				await tx
					.insert(templateSkill)
					.values(skills.map((link) => ({ templateId: current.templateId, ...link })));
			}
		}
	});
}

export type ItemReview = 'activate' | 'retire';

/** Activates a draft or retires an item that is not retired. Undefined when the status does not allow it. */
export async function reviewManualItem(
	db: Executor,
	itemId: string,
	action: ItemReview
): Promise<boolean> {
	const rows = await db
		.update(item)
		.set({ status: action === 'activate' ? 'active' : 'retired' })
		.where(
			and(
				eq(item.id, itemId),
				eq(item.source, 'manual'),
				action === 'activate'
					? or(eq(item.status, 'draft'), eq(item.status, 'suspended'))
					: sql`${item.status} <> 'retired'`
			)
		)
		.returning({ id: item.id });
	return rows.length > 0;
}

/** Skills linked to a hand-written item, in a stable order, for the form. */
export async function listItemSkillLinks(db: Executor, itemId: string): Promise<SkillLink[]> {
	return db
		.select({ skillId: itemSkill.skillId, role: itemSkill.role })
		.from(itemSkill)
		.where(eq(itemSkill.itemId, itemId))
		.orderBy(asc(itemSkill.role), asc(itemSkill.skillId));
}
