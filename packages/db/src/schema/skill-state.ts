import {
	expertiseLevels,
	learnerStatuses,
	type ExpertiseLevel,
	type LearnerStatus
} from '@teach/core';
import type { SerialCard, SkillFold } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	doublePrecision,
	index,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	smallint,
	text,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersion,
	hasSchemaVersionOrNull,
	id,
	isOneOf,
	timestamptz,
	updatedAt,
	type Versioned
} from './columns';
import { course, skill } from './course';
import { attempt } from './learning';
import { policy } from './policy';
import { user } from './user';

/** A scheduler card as stored in the review log. */
export type StoredCard = SerialCard & { schema_version: 1 };

/**
 * The derived state of one skill for one learner: a cache, rebuilt from the attempt log under a
 * policy version (see `rebuildSkillStates`). `status` is the effective status, including the
 * inference of prerequisites from harder skills; `counters` is the fold of the skill's own log,
 * from which the next attempt is applied without reading the log again.
 */
export const skillState = pgTable(
	'skill_state',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		status: text('status').$type<LearnerStatus>().notNull().default('unseen'),
		fragile: boolean('fragile').notNull().default(false),
		expertise: text('expertise').$type<ExpertiseLevel>().notNull().default('novice'),
		stability: doublePrecision('stability'),
		difficulty: doublePrecision('difficulty'),
		dueAt: timestamptz('due_at'),
		lastReviewAt: timestamptz('last_review_at'),
		reps: integer('reps').notNull().default(0),
		lapses: integer('lapses').notNull().default(0),
		counters: jsonb('counters').$type<SkillFold>().notNull(),
		policyVersion: integer('policy_version')
			.notNull()
			.references(() => policy.version),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.skillId] }),
		check('skill_state_status', isOneOf(table.status, learnerStatuses)),
		check('skill_state_expertise', isOneOf(table.expertise, expertiseLevels)),
		check('skill_state_reps', sql`${table.reps} >= 0 and ${table.lapses} >= 0`),
		check('skill_state_counters_schema_version', hasSchemaVersion(table.counters)),
		// What is due for this learner in this course.
		index('skill_state_user_course_due_idx').on(table.userId, table.courseId, table.dueAt)
	]
);

/**
 * One scheduled review: the attempt, the grade it got, and the card before and after. Kept in
 * full as input for later parameter fitting. At most one row per attempt, which makes writing it
 * again after a rebuild harmless. `state_before` is null for the first review of a skill.
 */
export const reviewLog = pgTable(
	'review_log',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		attemptId: uuid('attempt_id')
			.notNull()
			.references(() => attempt.id, { onDelete: 'cascade' }),
		grade: smallint('grade').notNull(),
		stateBefore: jsonb('state_before').$type<Versioned & Partial<StoredCard>>(),
		stateAfter: jsonb('state_after').$type<Versioned & Partial<StoredCard>>().notNull(),
		elapsedDays: integer('elapsed_days').notNull(),
		scheduledDays: integer('scheduled_days').notNull(),
		algorithm: text('algorithm').notNull(),
		reviewedAt: timestamptz('reviewed_at').notNull(),
		createdAt: createdAt()
	},
	(table) => [
		unique('review_log_attempt_unique').on(table.attemptId),
		check('review_log_grade', sql`${table.grade} between 1 and 4`),
		check('review_log_days', sql`${table.elapsedDays} >= 0 and ${table.scheduledDays} >= 0`),
		check('review_log_state_before_schema_version', hasSchemaVersionOrNull(table.stateBefore)),
		check('review_log_state_after_schema_version', hasSchemaVersion(table.stateAfter)),
		index('review_log_user_skill_reviewed_idx').on(table.userId, table.skillId, table.reviewedAt)
	]
);
