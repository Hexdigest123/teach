import type {
	AnswerType,
	CheckerSpec,
	SkillRole,
	TargetLevel,
	TaskKind,
	TemplateCreator,
	TemplatePurpose,
	TemplateStatus,
	VersionedJson
} from '@teach/core';
import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../client';
import { itemTemplate, templateSkill } from '../schema';
import { LearningError } from './learning-error';
import { assertSkillsInCourse } from './skill';

export type ItemTemplate = typeof itemTemplate.$inferSelect;

export interface SkillLink {
	skillId: string;
	role: SkillRole;
}

export interface NewItemTemplate {
	courseId: string;
	answerType: AnswerType;
	purpose?: TemplatePurpose;
	targetLevel?: TargetLevel;
	promptTemplateMd: string;
	paramSchema?: VersionedJson;
	generatorCode?: string;
	solverCode?: string;
	checkerSpec?: CheckerSpec;
	distractors?: VersionedJson;
	rubric?: VersionedJson;
	hints?: VersionedJson;
	solutionTemplateMd?: string;
	workedSteps?: VersionedJson;
	taskKind?: TaskKind;
	originSourceTaskId?: string;
	originExtract?: VersionedJson;
	expectedSeconds?: number;
	status?: TemplateStatus;
	createdBy?: TemplateCreator;
	model?: string;
	promptVersion?: string;
	skills?: SkillLink[];
}

/** At most one skill is the primary one; the check applies to templates and items alike. */
export function assertOnePrimary(links: readonly SkillLink[]): void {
	if (links.filter((link) => link.role === 'primary').length > 1) {
		throw new LearningError('two_primary_skills', 'at most one skill can be primary');
	}
}

/** Creates a template with its skills in one transaction. */
export async function createItemTemplate(
	db: Executor,
	input: NewItemTemplate
): Promise<ItemTemplate> {
	const { skills = [], ...columns } = input;
	assertOnePrimary(skills);
	return db.transaction(async (tx) => {
		await assertSkillsInCourse(
			tx,
			input.courseId,
			skills.map((link) => link.skillId)
		);
		const [row] = await tx.insert(itemTemplate).values(columns).returning();
		if (skills.length > 0) {
			await tx
				.insert(templateSkill)
				.values(skills.map((link) => ({ templateId: row!.id, ...link })));
		}
		return row!;
	});
}

export async function findItemTemplate(
	db: Executor,
	id: string
): Promise<ItemTemplate | undefined> {
	const [row] = await db.select().from(itemTemplate).where(eq(itemTemplate.id, id)).limit(1);
	return row;
}

export async function listItemTemplates(
	db: Executor,
	courseId: string,
	filter: { status?: TemplateStatus } = {}
): Promise<ItemTemplate[]> {
	return db
		.select()
		.from(itemTemplate)
		.where(
			and(
				eq(itemTemplate.courseId, courseId),
				filter.status === undefined ? undefined : eq(itemTemplate.status, filter.status)
			)
		)
		.orderBy(asc(itemTemplate.createdAt), asc(itemTemplate.id));
}

export async function setItemTemplateStatus(
	db: Executor,
	id: string,
	status: TemplateStatus
): Promise<ItemTemplate | undefined> {
	const [row] = await db
		.update(itemTemplate)
		.set({ status })
		.where(eq(itemTemplate.id, id))
		.returning();
	return row;
}

export async function listTemplateSkills(db: Executor, templateId: string): Promise<SkillLink[]> {
	return db
		.select({ skillId: templateSkill.skillId, role: templateSkill.role })
		.from(templateSkill)
		.where(eq(templateSkill.templateId, templateId))
		.orderBy(asc(templateSkill.role), asc(templateSkill.skillId));
}

/** Replaces the skills of a template. */
export async function setTemplateSkills(
	db: Executor,
	templateId: string,
	skills: SkillLink[]
): Promise<void> {
	assertOnePrimary(skills);
	await db.transaction(async (tx) => {
		const template = await findItemTemplate(tx, templateId);
		if (!template) throw new LearningError('not_found', 'template not found');
		await assertSkillsInCourse(
			tx,
			template.courseId,
			skills.map((link) => link.skillId)
		);
		await tx.delete(templateSkill).where(eq(templateSkill.templateId, templateId));
		if (skills.length > 0) {
			await tx.insert(templateSkill).values(skills.map((link) => ({ templateId, ...link })));
		}
	});
}
