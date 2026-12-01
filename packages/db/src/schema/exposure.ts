import { check, index, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core';
import { isOneOf, timestamptz } from './columns';
import { course } from './course';
import { item } from './item';
import { user } from './user';

/** What the learner did with an item without answering it. */
export const exposureKinds = ['worked_example'] as const;
export type ExposureKind = (typeof exposureKinds)[number];

/**
 * An item the learner has seen without an attempt: a worked example read in an introduction.
 * Seen counts like answered when a variant is chosen (`lastAttemptTimes`), so that a check does
 * not ask a task whose solution was just read. One row per learner and item; `seen_at` is the
 * last time. It is no evidence of anything and never enters the derivation of skill status.
 */
export const itemExposure = pgTable(
	'item_exposure',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		itemId: uuid('item_id')
			.notNull()
			.references(() => item.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<ExposureKind>().notNull(),
		seenAt: timestamptz('seen_at').notNull().defaultNow()
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.itemId] }),
		check('item_exposure_kind', isOneOf(table.kind, exposureKinds)),
		index('item_exposure_user_course_idx').on(table.userId, table.courseId)
	]
);
