import {
	answerTypes,
	itemSources,
	itemStatuses,
	skillRoles,
	targetLevels,
	taskKinds,
	templateCreators,
	templatePurposes,
	templateStatuses,
	type AnswerType,
	type CheckerSpec,
	type ItemChoices,
	type ItemSource,
	type ItemStatus,
	type ItemTests,
	type SkillRole,
	type TargetLevel,
	type TaskKind,
	type TemplateCreator,
	type TemplatePurpose,
	type TemplateStatus,
	type VersionedJson
} from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	unique,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import { course, skill } from './course';
import {
	createdAt,
	hasSchemaVersion,
	hasSchemaVersionOrNull,
	id,
	isOneOf,
	updatedAt
} from './columns';

/**
 * A recipe for items: the prompt with placeholders, how parameters are drawn, the checker, the
 * distractors and the hints. Editing or retiring a template never changes an item that exists.
 * `origin_source_task_id` becomes a foreign key together with `source_task`, in M4.
 */
export const itemTemplate = pgTable(
	'item_template',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		answerType: text('answer_type').$type<AnswerType>().notNull(),
		purpose: text('purpose').$type<TemplatePurpose>().notNull().default('check'),
		targetLevel: text('target_level').$type<TargetLevel>().notNull().default('apply'),
		promptTemplateMd: text('prompt_template_md').notNull(),
		paramSchema: jsonb('param_schema').$type<VersionedJson>(),
		generatorCode: text('generator_code'),
		solverCode: text('solver_code'),
		checkerSpec: jsonb('checker_spec').$type<CheckerSpec>(),
		distractors: jsonb('distractors').$type<VersionedJson>(),
		rubric: jsonb('rubric').$type<VersionedJson>(),
		hints: jsonb('hints').$type<VersionedJson>(),
		/** The worked solution with placeholders; `{{answer}}` stands for the solver's answer. */
		solutionTemplateMd: text('solution_template_md'),
		/**
		 * The worked solution as steps, each with the principle that justifies it:
		 * `{ schema_version, steps: [{ text_md, principle }] }`, with placeholders like the solution.
		 * Worked examples have it; the faded and completion items of an introduction are cut from it.
		 */
		workedSteps: jsonb('worked_steps').$type<VersionedJson>(),
		/** Conceptual or procedural, decided when the template is drafted; its items state it as `params.kind`. */
		taskKind: text('task_kind').$type<TaskKind>(),
		expectedSeconds: integer('expected_seconds').notNull().default(120),
		originSourceTaskId: uuid('origin_source_task_id'),
		/**
		 * What the lecturer's own solution says, read by a model: `{ schema_version, code,
		 * solution_text }`. `code` defines `origin()`, which returns the parameters of the source
		 * task and the lecturer's answer; gate G3 compares the solver with it.
		 */
		originExtract: jsonb('origin_extract').$type<VersionedJson>(),
		status: text('status').$type<TemplateStatus>().notNull().default('draft'),
		validationReport: jsonb('validation_report').$type<VersionedJson>(),
		createdBy: text('created_by').$type<TemplateCreator>().notNull().default('user'),
		model: text('model'),
		promptVersion: text('prompt_version'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		// The pair is what an item points at, so that an item cannot belong to another course than its template.
		unique('item_template_id_course_unique').on(table.id, table.courseId),
		check('item_template_answer_type', isOneOf(table.answerType, answerTypes)),
		check('item_template_purpose', isOneOf(table.purpose, templatePurposes)),
		check('item_template_target_level', isOneOf(table.targetLevel, targetLevels)),
		check('item_template_status', isOneOf(table.status, templateStatuses)),
		check('item_template_created_by', isOneOf(table.createdBy, templateCreators)),
		check('item_template_expected_seconds', sql`${table.expectedSeconds} > 0`),
		check('item_template_param_schema', hasSchemaVersionOrNull(table.paramSchema)),
		check('item_template_checker_spec', hasSchemaVersionOrNull(table.checkerSpec)),
		check('item_template_distractors', hasSchemaVersionOrNull(table.distractors)),
		check('item_template_rubric', hasSchemaVersionOrNull(table.rubric)),
		check('item_template_hints', hasSchemaVersionOrNull(table.hints)),
		check('item_template_worked_steps', hasSchemaVersionOrNull(table.workedSteps)),
		check(
			'item_template_task_kind',
			sql`${table.taskKind} is null or ${isOneOf(table.taskKind, taskKinds)}`
		),
		check('item_template_origin_extract', hasSchemaVersionOrNull(table.originExtract)),
		check('item_template_validation_report', hasSchemaVersionOrNull(table.validationReport)),
		index('item_template_course_status_idx').on(table.courseId, table.status)
	]
);

/** The skills a template trains. Skills of one course only; the query layer checks it. */
export const templateSkill = pgTable(
	'template_skill',
	{
		templateId: uuid('template_id')
			.notNull()
			.references(() => itemTemplate.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		role: text('role').$type<SkillRole>().notNull().default('primary')
	},
	(table) => [
		primaryKey({ columns: [table.templateId, table.skillId] }),
		check('template_skill_role', isOneOf(table.role, skillRoles)),
		uniqueIndex('template_skill_one_primary_idx')
			.on(table.templateId)
			.where(sql`${table.role} = 'primary'`),
		index('template_skill_skill_idx').on(table.skillId)
	]
);

/**
 * A frozen instance of a template: its own rendered prompt, expected answer and resolved checker
 * specification. `expected`, `checker_spec`, `tests`, `hints`, `params` and
 * `reference_solution_md` are never sent to the browser before a verdict exists; `choices` and
 * the visible part of `tests` are the public layout of the answer input. `core` has the two
 * item types and the projection between them. `expected_seconds` is copied from the template.
 *
 * `source_task_id` becomes a foreign key together with `source_task`, in M4.
 */
export const item = pgTable(
	'item',
	{
		id: id(),
		templateId: uuid('template_id').notNull(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		variantKey: text('variant_key').notNull(),
		answerType: text('answer_type').$type<AnswerType>().notNull(),
		params: jsonb('params')
			.$type<VersionedJson>()
			.notNull()
			.default(sql`'{"schema_version": 1}'::jsonb`),
		promptMd: text('prompt_md').notNull(),
		expected: jsonb('expected').$type<VersionedJson>(),
		checkerSpec: jsonb('checker_spec').$type<CheckerSpec>().notNull(),
		referenceSolutionMd: text('reference_solution_md'),
		hints: jsonb('hints').$type<VersionedJson>(),
		/** The template's worked steps for this variant's parameters; server only, like the solution. */
		workedSteps: jsonb('worked_steps').$type<VersionedJson>(),
		choices: jsonb('choices').$type<ItemChoices>(),
		tests: jsonb('tests').$type<ItemTests>(),
		expectedSeconds: integer('expected_seconds').notNull().default(120),
		source: text('source').$type<ItemSource>().notNull().default('manual'),
		sourceTaskId: uuid('source_task_id'),
		heldout: boolean('heldout').notNull().default(false),
		status: text('status').$type<ItemStatus>().notNull().default('draft'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		foreignKey({
			name: 'item_template_course_fk',
			columns: [table.templateId, table.courseId],
			foreignColumns: [itemTemplate.id, itemTemplate.courseId]
		}).onDelete('cascade'),
		unique('item_template_variant_unique').on(table.templateId, table.variantKey),
		// What an attempt points at, so that an attempt cannot belong to another course than its item.
		unique('item_id_course_unique').on(table.id, table.courseId),
		check('item_answer_type', isOneOf(table.answerType, answerTypes)),
		check('item_variant_key', sql`length(btrim(${table.variantKey})) > 0`),
		check('item_source', isOneOf(table.source, itemSources)),
		check('item_status', isOneOf(table.status, itemStatuses)),
		check('item_expected_seconds', sql`${table.expectedSeconds} > 0`),
		check('item_params_schema_version', hasSchemaVersion(table.params)),
		check('item_expected_schema_version', hasSchemaVersionOrNull(table.expected)),
		check('item_checker_spec_schema_version', hasSchemaVersion(table.checkerSpec)),
		check('item_hints_schema_version', hasSchemaVersionOrNull(table.hints)),
		check('item_worked_steps_schema_version', hasSchemaVersionOrNull(table.workedSteps)),
		check('item_choices_schema_version', hasSchemaVersionOrNull(table.choices)),
		check('item_tests_schema_version', hasSchemaVersionOrNull(table.tests)),
		index('item_course_status_idx').on(table.courseId, table.status)
	]
);

/** The skills an item trains: copied from its template, editable. At most one is primary. */
export const itemSkill = pgTable(
	'item_skill',
	{
		itemId: uuid('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		role: text('role').$type<SkillRole>().notNull().default('primary')
	},
	(table) => [
		primaryKey({ columns: [table.itemId, table.skillId] }),
		check('item_skill_role', isOneOf(table.role, skillRoles)),
		uniqueIndex('item_skill_one_primary_idx')
			.on(table.itemId)
			.where(sql`${table.role} = 'primary'`),
		// Unseen variants of a skill: joined with `item (status)`.
		index('item_skill_skill_item_idx').on(table.skillId, table.itemId)
	]
);
