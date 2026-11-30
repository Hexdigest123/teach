import { flagKinds, flagStatuses, type FlagKind, type FlagStatus } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	foreignKey,
	index,
	jsonb,
	pgTable,
	text,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersion,
	id,
	isOneOf,
	timestamptz,
	updatedAt,
	type Versioned
} from './columns';
import { course } from './course';
import { item } from './item';
import { attempt } from './learning';
import { user } from './user';

/**
 * A learner's flag on an item. A flag with the kind `verdict_appeal` carries the attempt whose
 * verdict is disputed; accepting it adds corrected verdicts and never edits the attempt log.
 * `resolved_*` is set together with the status. `checker_at_fault` is the editor's statement
 * that the item or its checker, not only this verdict, was wrong: it suspends the item.
 */
export const itemFlag = pgTable(
	'item_flag',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		itemId: uuid('item_id').notNull(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<FlagKind>().notNull(),
		note: text('note').notNull().default(''),
		attemptId: uuid('attempt_id').references(() => attempt.id, { onDelete: 'cascade' }),
		status: text('status').$type<FlagStatus>().notNull().default('open'),
		checkerAtFault: boolean('checker_at_fault').notNull().default(false),
		resolvedBy: uuid('resolved_by').references(() => user.id, { onDelete: 'set null' }),
		resolvedAt: timestamptz('resolved_at'),
		resolutionNote: text('resolution_note'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		foreignKey({
			name: 'item_flag_item_course_fk',
			columns: [table.itemId, table.courseId],
			foreignColumns: [item.id, item.courseId]
		}).onDelete('cascade'),
		check('item_flag_kind', isOneOf(table.kind, flagKinds)),
		check('item_flag_status', isOneOf(table.status, flagStatuses)),
		check('item_flag_note_length', sql`length(${table.note}) <= 1000`),
		check(
			'item_flag_appeal_attempt',
			sql`(${table.kind} = 'verdict_appeal') = (${table.attemptId} is not null)`
		),
		check('item_flag_resolved', sql`(${table.status} = 'open') = (${table.resolvedAt} is null)`),
		// One open flag of a kind per learner and item: a second tap changes nothing.
		uniqueIndex('item_flag_one_open_idx')
			.on(table.userId, table.itemId, table.kind)
			.where(sql`${table.status} = 'open' and ${table.kind} <> 'verdict_appeal'`),
		// A verdict is appealed once.
		uniqueIndex('item_flag_one_appeal_idx')
			.on(table.attemptId)
			.where(sql`${table.kind} = 'verdict_appeal'`),
		index('item_flag_course_status_idx').on(table.courseId, table.status, table.createdAt),
		index('item_flag_item_idx').on(table.itemId)
	]
);

/**
 * The state of one bulk approval of templates (REV-3): the templates that were clean when it was
 * started with the fingerprint of their reports, the random sample drawn by the server, which
 * of the sample the person has looked at and which they rejected. The approval is refused until
 * the sample is looked at; `applied_at` makes it a one-off.
 */
export const templateBulkReview = pgTable(
	'template_bulk_review',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		state: jsonb('state').$type<Versioned>().notNull(),
		appliedAt: timestamptz('applied_at'),
		createdAt: createdAt()
	},
	(table) => [
		check('template_bulk_review_state', hasSchemaVersion(table.state)),
		index('template_bulk_review_course_idx').on(table.courseId, table.createdAt)
	]
);
