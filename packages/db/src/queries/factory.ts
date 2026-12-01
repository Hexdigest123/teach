import type { AnswerType, CheckerSpec, ItemChoices, SkillKind, TargetLevel } from '@teach/core';
import { and, asc, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	course,
	item,
	itemSkill,
	itemTemplate,
	misconception,
	skill,
	sourceChunk,
	sourceDocument,
	sourceTask,
	sourceTaskSkill,
	templateSkill
} from '../schema';
import type { VersionedJson } from '@teach/core';

/**
 * What the item factory reads and writes (docs/06, stages 7 to 10). The material of a template
 * is never the held-out mock exam and never a calibration exam, whose tasks are used unchanged:
 * `usableForTemplates` is the one rule, and every read of source text here goes through it.
 */
const usableForTemplates = or(
	ne(sourceDocument.kind, 'exam'),
	eq(sourceDocument.examRole, 'practice')
);

export interface FactorySkill {
	id: string;
	slug: string;
	name: string;
	descriptionMd: string;
	kind: SkillKind;
	targetLevel: TargetLevel;
	examWeight: number;
	chunkIds: string[];
}

/** The approved skills of a course, the heaviest in the exam first: generation proceeds in this order. */
export async function factorySkills(db: Executor, courseId: string): Promise<FactorySkill[]> {
	const rows = await db
		.select()
		.from(skill)
		.where(and(eq(skill.courseId, courseId), eq(skill.status, 'approved')))
		.orderBy(desc(skill.examWeight), asc(skill.slug));
	return rows.map((row) => ({
		id: row.id,
		slug: row.slug,
		name: row.name,
		descriptionMd: row.descriptionMd,
		kind: row.kind,
		targetLevel: row.targetLevel,
		examWeight: row.examWeight,
		chunkIds: row.origin.chunk_ids
	}));
}

export interface FactoryTask {
	id: string;
	label: string;
	promptMd: string;
	/** The text of the task it is a part of, for a sub-task. */
	contextMd: string | null;
	solutionMd: string | null;
	points: number | null;
	documentKind: string;
}

/**
 * The tasks of old sheets and practice exams whose primary skill is this one, in document order.
 * A task with a solution can anchor a template (gate G3).
 */
export async function factoryTasks(db: Executor, skillId: string): Promise<FactoryTask[]> {
	const parent = sql`(select p.prompt_md from source_task p where p.id = ${sourceTask.parentId})`;
	const rows = await db
		.select({
			id: sourceTask.id,
			label: sourceTask.label,
			promptMd: sourceTask.promptMd,
			contextMd: sql<string | null>`${parent}`,
			solutionMd: sourceTask.solutionMd,
			points: sourceTask.points,
			documentKind: sourceDocument.kind
		})
		.from(sourceTaskSkill)
		.innerJoin(sourceTask, eq(sourceTask.id, sourceTaskSkill.sourceTaskId))
		.innerJoin(sourceDocument, eq(sourceDocument.id, sourceTask.documentId))
		.where(
			and(
				eq(sourceTaskSkill.skillId, skillId),
				eq(sourceTaskSkill.role, 'primary'),
				eq(sourceTask.role, 'task'),
				usableForTemplates
			)
		)
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id), asc(sourceTask.ordinal));
	return rows;
}

export interface FactoryChunk {
	id: string;
	kind: string;
	contentMd: string;
}

/** The chunks a skill points to, in document order, without any of a document that templates must not read. */
export async function factoryChunks(
	db: Executor,
	courseId: string,
	chunkIds: readonly string[]
): Promise<FactoryChunk[]> {
	if (chunkIds.length === 0) return [];
	return db
		.select({ id: sourceChunk.id, kind: sourceChunk.kind, contentMd: sourceChunk.contentMd })
		.from(sourceChunk)
		.innerJoin(sourceDocument, eq(sourceDocument.id, sourceChunk.documentId))
		.where(
			and(
				eq(sourceChunk.courseId, courseId),
				inArray(sourceChunk.id, [...chunkIds]),
				usableForTemplates
			)
		)
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id), asc(sourceChunk.ordinal));
}

export interface FactoryMisconception {
	id: string;
	label: string;
	descriptionMd: string;
}

/** The misconceptions of a skill that were not retired: what the distractors are written from. */
export async function factoryMisconceptions(
	db: Executor,
	skillId: string
): Promise<FactoryMisconception[]> {
	return db
		.select({
			id: misconception.id,
			label: misconception.label,
			descriptionMd: misconception.descriptionMd
		})
		.from(misconception)
		.where(and(eq(misconception.skillId, skillId), ne(misconception.status, 'retired')))
		.orderBy(asc(misconception.createdAt), asc(misconception.id));
}

export interface SkillTemplate {
	id: string;
	status: string;
	purpose: string;
	answerType: AnswerType;
	promptTemplateMd: string;
	solverCode: string | null;
	originSourceTaskId: string | null;
	createdBy: string;
	/** A worked example with structured steps (`worked_steps`); absent where it was not read. */
	hasWorkedSteps?: boolean;
}

/** The templates that train a skill (any role), the retired ones left out. */
export async function skillTemplates(db: Executor, skillId: string): Promise<SkillTemplate[]> {
	return db
		.select({
			id: itemTemplate.id,
			status: itemTemplate.status,
			purpose: itemTemplate.purpose,
			answerType: itemTemplate.answerType,
			promptTemplateMd: itemTemplate.promptTemplateMd,
			solverCode: itemTemplate.solverCode,
			originSourceTaskId: itemTemplate.originSourceTaskId,
			createdBy: itemTemplate.createdBy,
			hasWorkedSteps: sql<boolean>`${itemTemplate.workedSteps} is not null`
		})
		.from(templateSkill)
		.innerJoin(itemTemplate, eq(itemTemplate.id, templateSkill.templateId))
		.where(and(eq(templateSkill.skillId, skillId), ne(itemTemplate.status, 'retired')))
		.orderBy(asc(itemTemplate.createdAt), asc(itemTemplate.id));
}

/** Approved skills with their exam weight and the number of approved check templates: the input of the coverage. */
export async function coverageInputs(
	db: Executor,
	courseId: string
): Promise<{ skillId: string; examWeight: number; approvedTemplates: number }[]> {
	const rows = await db.execute<{ id: string; exam_weight: number; n: number }>(sql`
		select s.id, s.exam_weight,
			(select count(*)::int from template_skill ts
				join item_template t on t.id = ts.template_id
				where ts.skill_id = s.id and ts.role = 'primary'
					and t.status = 'approved' and t.purpose = 'check') as n
		from skill s
		where s.course_id = ${courseId} and s.status = 'approved'
		order by s.exam_weight desc, s.slug`);
	return rows.rows.map((row) => ({
		skillId: row.id,
		examWeight: Number(row.exam_weight),
		approvedTemplates: row.n
	}));
}

export interface VariantCount {
	templateId: string;
	skillId: string;
	/** Active items of this template. */
	items: number;
}

/** Per approved check template and its primary skill: how many active variants exist. */
export async function variantCounts(db: Executor, courseId: string): Promise<VariantCount[]> {
	const rows = await db.execute<{ template_id: string; skill_id: string; n: number }>(sql`
		select t.id as template_id, ts.skill_id,
			(select count(*)::int from item i where i.template_id = t.id and i.status = 'active') as n
		from item_template t
		join template_skill ts on ts.template_id = t.id and ts.role = 'primary'
		where t.course_id = ${courseId} and t.status = 'approved' and t.purpose = 'check'
		order by t.created_at, t.id`);
	return rows.rows.map((row) => ({
		templateId: row.template_id,
		skillId: row.skill_id,
		items: row.n
	}));
}

/** The variant keys and rendered prompts a template already has, for the step that removes duplicates. */
export async function existingVariants(
	db: Executor,
	templateId: string
): Promise<{ variantKey: string; promptMd: string }[]> {
	return db
		.select({ variantKey: item.variantKey, promptMd: item.promptMd })
		.from(item)
		.where(eq(item.templateId, templateId));
}

export interface NewVariant {
	variantKey: string;
	answerType: AnswerType;
	params: VersionedJson;
	promptMd: string;
	expected: VersionedJson;
	checkerSpec: CheckerSpec;
	referenceSolutionMd: string | null;
	hints: VersionedJson | null;
	/** The worked steps of the template, rendered for this variant; null when it has none. */
	workedSteps?: VersionedJson | null;
	choices: ItemChoices | null;
	expectedSeconds: number;
}

/**
 * Stores variants of an approved template as frozen, active items with the skills of the
 * template. A key that exists is left as it is (an item that was answered is never changed), so
 * the call can be repeated. Returns the number of items that were new.
 */
export async function insertVariants(
	db: Executor,
	template: { id: string; courseId: string; originSourceTaskId: string | null },
	variants: readonly NewVariant[]
): Promise<number> {
	if (variants.length === 0) return 0;
	return db.transaction(async (tx) => {
		const links = await tx
			.select({ skillId: templateSkill.skillId, role: templateSkill.role })
			.from(templateSkill)
			.where(eq(templateSkill.templateId, template.id));
		const rows = await tx
			.insert(item)
			.values(
				variants.map((variant) => ({
					templateId: template.id,
					courseId: template.courseId,
					...variant,
					source: 'generated' as const,
					sourceTaskId: template.originSourceTaskId,
					status: 'active' as const
				}))
			)
			.onConflictDoNothing()
			.returning({ id: item.id });
		if (rows.length > 0 && links.length > 0)
			await tx
				.insert(itemSkill)
				.values(rows.flatMap((row) => links.map((link) => ({ itemId: row.id, ...link }))));
		return rows.length;
	});
}

/** The course becomes active once the threshold is reached. Does nothing in any other status. */
export async function activateCourse(db: Executor, courseId: string): Promise<boolean> {
	const rows = await db
		.update(course)
		.set({ status: 'active' })
		.where(and(eq(course.id, courseId), inArray(course.status, ['processing', 'review'])))
		.returning({ id: course.id });
	return rows.length > 0;
}
