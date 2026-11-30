import {
	courseMemberRoles,
	examRoles,
	parseStatuses,
	sourceKinds,
	type CourseMemberRole,
	type ExamRole,
	type ParseStatus,
	type SourceKind
} from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	date,
	doublePrecision,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, updatedAt } from './columns';
import { course } from './course';
import { user } from './user';

/**
 * Who belongs to a course and in what role. The creator is the `owner`; editors and learners
 * come with sharing (M10). A course is reached only through a row here.
 */
export const courseMember = pgTable(
	'course_member',
	{
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		role: text('role').$type<CourseMemberRole>().notNull(),
		createdAt: createdAt()
	},
	(table) => [
		primaryKey({ columns: [table.courseId, table.userId] }),
		check('course_member_role', isOneOf(table.role, courseMemberRoles)),
		index('course_member_user_idx').on(table.userId)
	]
);

/** The eight colours a course can take, in the order of the swatches. Identity only. */
export const enrollmentAccents = [
	'red',
	'orange',
	'yellow',
	'green',
	'teal',
	'blue',
	'violet',
	'pink'
] as const;
export type EnrollmentAccent = (typeof enrollmentAccents)[number];

/**
 * One person's study settings for one course: exam date, target retention, daily minutes and
 * the colour of the course for this person. Diagnosis state comes with the milestone that
 * needs it.
 */
export const enrollment = pgTable(
	'enrollment',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		examDate: date('exam_date', { mode: 'string' }),
		targetRetention: doublePrecision('target_retention').notNull().default(0.9),
		dailyMinutes: integer('daily_minutes').notNull().default(20),
		reminders: boolean('reminders').notNull().default(true),
		accent: text('accent').$type<EnrollmentAccent>().notNull().default('blue'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.courseId] }),
		check(
			'enrollment_target_retention',
			sql`${table.targetRetention} >= 0.8 and ${table.targetRetention} <= 0.95`
		),
		check('enrollment_daily_minutes', sql`${table.dailyMinutes} between 5 and 480`),
		check('enrollment_accent', isOneOf(table.accent, enrollmentAccents)),
		index('enrollment_course_idx').on(table.courseId)
	]
);

/**
 * An uploaded file of a course. `storage_key` is where the driver keeps it; the file is
 * content-addressed, and the same bytes are not stored twice in a course. `exam_role` is set
 * exactly when `kind` is `exam`. `parse_status` starts at `uploaded`.
 */
export const sourceDocument = pgTable(
	'source_document',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<SourceKind>().notNull(),
		examRole: text('exam_role').$type<ExamRole>(),
		filename: text('filename').notNull(),
		mime: text('mime').notNull(),
		bytes: bigint('bytes', { mode: 'number' }).notNull(),
		sha256: text('sha256').notNull(),
		storageKey: text('storage_key').notNull(),
		pageCount: integer('page_count'),
		parseStatus: text('parse_status').$type<ParseStatus>().notNull().default('uploaded'),
		parser: text('parser'),
		parserVersion: text('parser_version'),
		uploadedBy: uuid('uploaded_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('source_document_course_sha_unique').on(table.courseId, table.sha256),
		check('source_document_kind', isOneOf(table.kind, sourceKinds)),
		check(
			'source_document_exam_role',
			sql`(${table.kind} = 'exam') = (${table.examRole} is not null)`
		),
		check(
			'source_document_exam_role_value',
			sql`${table.examRole} is null or ${table.examRole} in (${sql.raw(examRoles.map((role) => `'${role}'`).join(', '))})`
		),
		check('source_document_parse_status', isOneOf(table.parseStatus, parseStatuses)),
		check('source_document_filename', sql`length(btrim(${table.filename})) > 0`),
		check('source_document_sha256', sql`${table.sha256} ~ '^[0-9a-f]{64}$'`),
		check('source_document_bytes', sql`${table.bytes} >= 0`),
		index('source_document_course_idx').on(table.courseId, table.createdAt)
	]
);
