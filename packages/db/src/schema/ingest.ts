import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	type AnyPgColumn,
	unique,
	uniqueIndex,
	uuid,
	vector
} from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, updatedAt } from './columns';
import { course, skill } from './course';
import { sourceDocument } from './source';

/** The size of every embedding of an instance (docs 04: a fixed dimension per instance). */
export const EMBEDDING_DIMENSIONS = 1024;

export const pageMethods = ['direct', 'text-layer', 'vision'] as const;
export const chunkKinds = ['text', 'definition', 'theorem', 'example', 'task', 'solution'] as const;
export const taskRoles = ['task', 'solution'] as const;
export const pairings = ['label', 'similarity'] as const;
export const edgeTypes = ['requires', 'confusable'] as const;
export const edgeStatuses = ['draft', 'approved'] as const;
export const misconceptionStatuses = ['draft', 'approved', 'retired'] as const;
export const mappingRoles = ['primary', 'secondary'] as const;

/**
 * One page of a parsed document: the Markdown with LaTeX, the page image's key, and how far
 * the parse can be trusted. `needs_review` marks the pages the parse preview shows first;
 * `corrected` is set when a person fixed the page by hand, and `original_markdown` keeps what
 * the parser had made, so that the share of pages that needed correction can be measured.
 */
export const sourcePage = pgTable(
	'source_page',
	{
		id: id(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => sourceDocument.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		number: integer('number').notNull(),
		markdown: text('markdown').notNull(),
		originalMarkdown: text('original_markdown'),
		textLayer: text('text_layer'),
		confidence: doublePrecision('confidence').notNull(),
		method: text('method').notNull(),
		needsReview: boolean('needs_review').notNull().default(false),
		corrected: boolean('corrected').notNull().default(false),
		imageKey: text('image_key'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('source_page_document_number_unique').on(table.documentId, table.number),
		check('source_page_number', sql`${table.number} >= 1`),
		check('source_page_confidence', sql`${table.confidence} >= 0 and ${table.confidence} <= 1`),
		check('source_page_method', isOneOf(table.method, pageMethods)),
		index('source_page_course_idx').on(table.courseId)
	]
);

/**
 * A passage of a document that explanations cite and skills point back to. `ordinal` is the
 * position in the document and stays when the text is the same, so that ids stay put when
 * a document is processed again. `embedding` is filled by the `embed` slot.
 */
export const sourceChunk = pgTable(
	'source_chunk',
	{
		id: id(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => sourceDocument.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		ordinal: integer('ordinal').notNull(),
		pageFrom: integer('page_from').notNull(),
		pageTo: integer('page_to').notNull(),
		kind: text('kind').notNull(),
		contentMd: text('content_md').notNull(),
		contentHash: text('content_hash').notNull(),
		embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
		createdAt: createdAt()
	},
	(table) => [
		unique('source_chunk_document_ordinal_unique').on(table.documentId, table.ordinal),
		check(
			'source_chunk_pages',
			sql`${table.pageFrom} >= 1 and ${table.pageTo} >= ${table.pageFrom}`
		),
		check('source_chunk_kind', isOneOf(table.kind, chunkKinds)),
		index('source_chunk_course_idx').on(table.courseId),
		index('source_chunk_embedding_idx').using('hnsw', table.embedding.op('vector_cosine_ops'))
	]
);

/** A task of a sheet, an exam or a set of solutions, with its solution when one was paired. */
export const sourceTask = pgTable(
	'source_task',
	{
		id: id(),
		documentId: uuid('document_id')
			.notNull()
			.references(() => sourceDocument.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		parentId: uuid('parent_id').references((): AnyPgColumn => sourceTask.id, {
			onDelete: 'cascade'
		}),
		ordinal: integer('ordinal').notNull(),
		/**
		 * `task`, or `solution` for a model solution that was found in a document and has not (or
		 * not yet) been given to a task: its text is in `prompt_md`.
		 */
		role: text('role').notNull().default('task'),
		label: text('label').notNull(),
		promptMd: text('prompt_md').notNull(),
		solutionMd: text('solution_md'),
		points: doublePrecision('points'),
		pageFrom: integer('page_from').notNull(),
		pageTo: integer('page_to').notNull(),
		/** How the solution was found; null when there is none. */
		paired: text('paired'),
		createdAt: createdAt()
	},
	(table) => [
		unique('source_task_document_ordinal_unique').on(table.documentId, table.ordinal),
		check(
			'source_task_pages',
			sql`${table.pageFrom} >= 1 and ${table.pageTo} >= ${table.pageFrom}`
		),
		check('source_task_points', sql`${table.points} is null or ${table.points} >= 0`),
		check(
			'source_task_paired',
			sql`(${table.paired} is null) = (${table.solutionMd} is null) and (${table.paired} is null or ${table.paired} in ('label', 'similarity'))`
		),
		check('source_task_label', sql`length(btrim(${table.label})) > 0`),
		check('source_task_role', isOneOf(table.role, taskRoles)),
		check('source_task_solution_rows', sql`${table.role} = 'task' or ${table.paired} is null`),
		index('source_task_course_idx').on(table.courseId),
		index('source_task_parent_idx').on(table.parentId)
	]
);

/** Which skills a source task tests: the basis of the exam weights. */
export const sourceTaskSkill = pgTable(
	'source_task_skill',
	{
		sourceTaskId: uuid('source_task_id')
			.notNull()
			.references(() => sourceTask.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		role: text('role').notNull(),
		share: doublePrecision('share').notNull()
	},
	(table) => [
		primaryKey({ columns: [table.sourceTaskId, table.skillId] }),
		check('source_task_skill_role', isOneOf(table.role, mappingRoles)),
		check('source_task_skill_share', sql`${table.share} > 0 and ${table.share} <= 1`),
		uniqueIndex('source_task_skill_one_primary')
			.on(table.sourceTaskId)
			.where(sql`${table.role} = 'primary'`),
		index('source_task_skill_skill_idx').on(table.skillId)
	]
);

/**
 * An edge of the skill graph. `requires` runs from the skill that is needed to the skill that
 * needs it and stays acyclic (edits go through the pure functions of the ingest package under
 * the course's advisory lock). A `confusable` pair is stored once, smaller id first.
 */
export const skillEdge = pgTable(
	'skill_edge',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		fromSkillId: uuid('from_skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		toSkillId: uuid('to_skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		type: text('type').notNull(),
		status: text('status').notNull().default('draft'),
		rationale: text('rationale').notNull().default(''),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('skill_edge_unique').on(table.fromSkillId, table.toSkillId, table.type),
		check('skill_edge_type', isOneOf(table.type, edgeTypes)),
		check('skill_edge_status', isOneOf(table.status, edgeStatuses)),
		check('skill_edge_not_self', sql`${table.fromSkillId} <> ${table.toSkillId}`),
		check(
			'skill_edge_confusable_order',
			sql`${table.type} <> 'confusable' or ${table.fromSkillId} < ${table.toSkillId}`
		),
		index('skill_edge_course_idx').on(table.courseId),
		index('skill_edge_to_idx').on(table.toSkillId)
	]
);

/** A typical wrong belief or step on a skill. At most five are active per skill (a trigger). */
export const misconception = pgTable(
	'misconception',
	{
		id: id(),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		label: text('label').notNull(),
		descriptionMd: text('description_md').notNull().default(''),
		status: text('status').notNull().default('draft'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('misconception_label', sql`length(btrim(${table.label})) > 0`),
		check('misconception_status', isOneOf(table.status, misconceptionStatuses)),
		index('misconception_skill_idx').on(table.skillId)
	]
);

/**
 * Which documents the skill graph was drafted from, and from which text. A document is drafted
 * again only when its chunks changed, so adding a document drafts that document and nothing else.
 */
export const documentDraft = pgTable(
	'document_draft',
	{
		documentId: uuid('document_id')
			.primaryKey()
			.references(() => sourceDocument.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		chunkHash: text('chunk_hash').notNull(),
		draftedAt: createdAt()
	},
	(table) => [index('document_draft_course_idx').on(table.courseId)]
);
