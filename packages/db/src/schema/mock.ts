import { mockExamStatuses, mockGradings, type MockExamStatus, type MockGrading } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	check,
	doublePrecision,
	foreignKey,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	text,
	unique,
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
import { studySession } from './learning';
import { sourceDocument } from './source';
import { user } from './user';

/**
 * A mock exam of a course: the parts of an old exam, each with its points. The tasks are frozen
 * copies of items (held out, retired), so that no study session, review screen or list of items
 * of the course ever shows them. Learners reach them only through their own open sitting.
 */
export const mockExam = pgTable(
	'mock_exam',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		/** The old exam it was built from, once ingestion extracts exams; null for one built from authored items. */
		sourceDocumentId: uuid('source_document_id').references(() => sourceDocument.id, {
			onDelete: 'set null'
		}),
		title: text('title').notNull(),
		durationMinutes: integer('duration_minutes').notNull(),
		totalPoints: doublePrecision('total_points').notNull().default(0),
		status: text('status').$type<MockExamStatus>().notNull().default('draft'),
		createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('mock_exam_id_course_unique').on(table.id, table.courseId),
		check('mock_exam_title', sql`length(btrim(${table.title})) > 0`),
		check('mock_exam_duration', sql`${table.durationMinutes} between 1 and 600`),
		check('mock_exam_total_points', sql`${table.totalPoints} >= 0`),
		check('mock_exam_status', isOneOf(table.status, mockExamStatuses)),
		index('mock_exam_course_idx').on(table.courseId, table.status)
	]
);

/** One task of a mock exam, in order, with its points. `grading` says who decides it: the checker of the item or the learner. */
export const mockExamPart = pgTable(
	'mock_exam_part',
	{
		id: id(),
		mockExamId: uuid('mock_exam_id').notNull(),
		courseId: uuid('course_id').notNull(),
		itemId: uuid('item_id').notNull(),
		ordinal: integer('ordinal').notNull(),
		points: doublePrecision('points').notNull(),
		grading: text('grading').$type<MockGrading>().notNull().default('checker')
	},
	(table) => [
		foreignKey({
			name: 'mock_exam_part_exam_fk',
			columns: [table.mockExamId, table.courseId],
			foreignColumns: [mockExam.id, mockExam.courseId]
		}).onDelete('cascade'),
		foreignKey({
			name: 'mock_exam_part_item_fk',
			columns: [table.itemId, table.courseId],
			foreignColumns: [item.id, item.courseId]
		}).onDelete('cascade'),
		unique('mock_exam_part_ordinal_unique').on(table.mockExamId, table.ordinal),
		unique('mock_exam_part_item_unique').on(table.mockExamId, table.itemId),
		check('mock_exam_part_ordinal', sql`${table.ordinal} >= 1`),
		check('mock_exam_part_points', sql`${table.points} > 0`),
		check('mock_exam_part_grading', isOneOf(table.grading, mockGradings))
	]
);

/**
 * One learner's sitting of a mock exam, at most one. `deadline_at` is fixed by the server when the
 * sitting starts. `predicted_band` is the readiness band computed from the learner's skill states
 * before the first task was shown, and never changes. `points_awarded` is set when every part is
 * decided.
 */
export const mockSitting = pgTable(
	'mock_sitting',
	{
		id: id(),
		mockExamId: uuid('mock_exam_id').notNull(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id').notNull(),
		studySessionId: uuid('study_session_id').notNull(),
		startedAt: timestamptz('started_at').notNull(),
		deadlineAt: timestamptz('deadline_at').notNull(),
		submittedAt: timestamptz('submitted_at'),
		gradedAt: timestamptz('graded_at'),
		pointsAwarded: doublePrecision('points_awarded'),
		totalPoints: doublePrecision('total_points').notNull(),
		predictedBand: jsonb('predicted_band').$type<Versioned>().notNull(),
		createdAt: createdAt()
	},
	(table) => [
		foreignKey({
			name: 'mock_sitting_exam_fk',
			columns: [table.mockExamId, table.courseId],
			foreignColumns: [mockExam.id, mockExam.courseId]
		}).onDelete('cascade'),
		foreignKey({
			name: 'mock_sitting_study_session_fk',
			columns: [table.studySessionId, table.userId, table.courseId],
			foreignColumns: [studySession.id, studySession.userId, studySession.courseId]
		}),
		// The held-out exam is sat once.
		unique('mock_sitting_once_unique').on(table.mockExamId, table.userId),
		check('mock_sitting_deadline', sql`${table.deadlineAt} > ${table.startedAt}`),
		check(
			'mock_sitting_points',
			sql`${table.pointsAwarded} is null or ${table.pointsAwarded} between 0 and ${table.totalPoints}`
		),
		check(
			'mock_sitting_graded',
			sql`(${table.gradedAt} is null) = (${table.pointsAwarded} is null)`
		),
		check('mock_sitting_predicted_band', hasSchemaVersion(table.predictedBand)),
		index('mock_sitting_user_idx').on(table.userId, table.courseId)
	]
);

/** The answer a learner has typed so far to one part of an open sitting, saved continuously and replaced on every save; later also their own points for it. */
export const mockSittingAnswer = pgTable(
	'mock_sitting_answer',
	{
		sittingId: uuid('sitting_id')
			.notNull()
			.references(() => mockSitting.id, { onDelete: 'cascade' }),
		partId: uuid('part_id')
			.notNull()
			.references(() => mockExamPart.id, { onDelete: 'cascade' }),
		answer: jsonb('answer').$type<Versioned>().notNull(),
		savedAt: timestamptz('saved_at').notNull(),
		/**
		 * The points the learner gave themselves after the sitting, for a part graded by self-assessment
		 * or one that no checker could decide. A self-assessment alone never resolves an attempt (the
		 * outcome needs an AI verdict that agrees), so these parts are not attempts and stay out of the
		 * schedule.
		 */
		selfPoints: doublePrecision('self_points'),
		selfAssessedAt: timestamptz('self_assessed_at')
	},
	(table) => [
		primaryKey({ columns: [table.sittingId, table.partId] }),
		check(
			'mock_sitting_answer_self_points',
			sql`(${table.selfPoints} is null) = (${table.selfAssessedAt} is null) and (${table.selfPoints} is null or ${table.selfPoints} >= 0)`
		),
		check('mock_sitting_answer_schema_version', hasSchemaVersion(table.answer))
	]
);
