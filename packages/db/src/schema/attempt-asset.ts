import { sql } from 'drizzle-orm';
import {
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	smallint,
	text,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersionOrNull,
	id,
	isOneOf,
	timestamptz,
	type Versioned
} from './columns';
import { course } from './course';
import { attempt, studySession } from './learning';
import { item } from './item';
import { user } from './user';

export const transcriptionStatuses = ['pending', 'done', 'failed'] as const;
export type TranscriptionStatus = (typeof transcriptionStatuses)[number];

/**
 * One photographed page of a handwritten answer. The pages of one answer share a `capture_id`
 * (the id of the first page); the transcription of the whole capture is kept on that first
 * page. `attempt_id` is set when the learner confirms the transcription and the answer goes
 * through the checker like a typed one.
 *
 * The photo is kept for a limited time (docs/08): `storage_key` is set to null and
 * `photo_removed_at` written when the retention job has deleted the file; the transcription
 * stays. The row of a person who leaves is deleted with the person; the files follow by the
 * retention job's sweep of keys without a row.
 */
export const attemptAsset = pgTable(
	'attempt_asset',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		studySessionId: uuid('study_session_id').notNull(),
		itemId: uuid('item_id').notNull(),
		captureId: uuid('capture_id').notNull(),
		page: smallint('page').notNull().default(0),
		attemptId: uuid('attempt_id').references(() => attempt.id, { onDelete: 'cascade' }),
		storageKey: text('storage_key'),
		sha256: text('sha256').notNull(),
		mediaType: text('media_type').notNull(),
		sizeBytes: integer('size_bytes').notNull(),
		width: integer('width'),
		height: integer('height'),
		transcriptionStatus: text('transcription_status')
			.$type<TranscriptionStatus>()
			.notNull()
			.default('pending'),
		/** What the model read, in the shape of the item: only on the first page of a capture. */
		transcription: jsonb('transcription').$type<Versioned>(),
		transcriptionMd: text('transcription_md'),
		transcriptionModel: text('transcription_model'),
		confirmedAt: timestamptz('confirmed_at'),
		photoRemovedAt: timestamptz('photo_removed_at'),
		createdAt: createdAt()
	},
	(table) => [
		foreignKey({
			name: 'attempt_asset_item_course_fk',
			columns: [table.itemId, table.courseId],
			foreignColumns: [item.id, item.courseId]
		}).onDelete('cascade'),
		foreignKey({
			name: 'attempt_asset_study_session_fk',
			columns: [table.studySessionId, table.userId, table.courseId],
			foreignColumns: [studySession.id, studySession.userId, studySession.courseId]
		}).onDelete('cascade'),
		check(
			'attempt_asset_transcription_status',
			isOneOf(table.transcriptionStatus, transcriptionStatuses)
		),
		check(
			'attempt_asset_transcription_schema_version',
			hasSchemaVersionOrNull(table.transcription)
		),
		check('attempt_asset_page', sql`${table.page} between 0 and 7`),
		check('attempt_asset_size', sql`${table.sizeBytes} > 0`),
		check('attempt_asset_sha256', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
		// A removed photo has no key; a kept one has.
		check(
			'attempt_asset_removal',
			sql`(${table.storageKey} is null) = (${table.photoRemovedAt} is not null)`
		),
		uniqueIndex('attempt_asset_capture_page_idx').on(table.captureId, table.page),
		index('attempt_asset_attempt_idx').on(table.attemptId),
		index('attempt_asset_user_idx').on(table.userId, table.createdAt),
		// What the retention job looks for: photos that are still there.
		index('attempt_asset_kept_idx')
			.on(table.confirmedAt, table.createdAt)
			.where(sql`${table.storageKey} is not null`)
	]
);
