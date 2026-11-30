import { badgeKinds, xpKinds, type BadgeKind, type XpKind } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	check,
	date,
	index,
	integer,
	jsonb,
	pgTable,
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
import { attempt } from './learning';
import { policy } from './policy';
import { user } from './user';

/**
 * One credit of XP. Written when an outcome is resolved, or when a milestone or a quest is
 * completed, and rebuilt from the log by the same job as `skill_state`. `xp` is always positive:
 * nothing removes XP. `source_key` names what the credit is for, so that writing it twice is
 * harmless. `local_day` is the day in the learner's time zone.
 */
export const xpEvent = pgTable(
	'xp_event',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		// A quest belongs to the person, not to a course.
		courseId: uuid('course_id').references(() => course.id, { onDelete: 'cascade' }),
		attemptId: uuid('attempt_id').references(() => attempt.id, { onDelete: 'cascade' }),
		kind: text('kind').$type<XpKind>().notNull(),
		xp: integer('xp').notNull(),
		localDay: date('local_day', { mode: 'string' }).notNull(),
		sourceKey: text('source_key').notNull(),
		policyVersion: integer('policy_version')
			.notNull()
			.references(() => policy.version),
		createdAt: createdAt()
	},
	(table) => [
		check('xp_event_kind', isOneOf(table.kind, xpKinds)),
		check('xp_event_positive', sql`${table.xp} > 0`),
		unique('xp_event_source_unique').on(table.userId, table.sourceKey, table.kind),
		index('xp_event_user_day_idx').on(table.userId, table.localDay)
	]
);

/** The cache of the game layer, one row per person. Rebuilt from `xp_event` and the log. */
export const gameState = pgTable(
	'game_state',
	{
		userId: uuid('user_id')
			.primaryKey()
			.references(() => user.id, { onDelete: 'cascade' }),
		xpTotal: integer('xp_total').notNull().default(0),
		xpWeek: integer('xp_week').notNull().default(0),
		weekStart: date('week_start', { mode: 'string' }),
		streakDays: integer('streak_days').notNull().default(0),
		streakBest: integer('streak_best').notNull().default(0),
		freezesHeld: integer('freezes_held').notNull().default(0),
		lastGoalDay: date('last_goal_day', { mode: 'string' }),
		policyVersion: integer('policy_version')
			.notNull()
			.references(() => policy.version),
		updatedAt: updatedAt()
	},
	(table) => [
		check(
			'game_state_non_negative',
			sql`${table.xpTotal} >= 0 and ${table.xpWeek} >= 0 and ${table.streakDays} >= 0
				and ${table.streakBest} >= ${table.streakDays} and ${table.freezesHeld} >= 0`
		)
	]
);

/**
 * A badge, kept for good: a policy change or a rebuild never revokes one. `evidence` holds the
 * ids that earned it and carries `schema_version`. A badge of no course has a null `course_id`;
 * the unique constraint treats nulls as equal.
 */
export const badgeAward = pgTable(
	'badge_award',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		badge: text('badge').$type<BadgeKind>().notNull(),
		tier: integer('tier').notNull().default(1),
		courseId: uuid('course_id').references(() => course.id, { onDelete: 'cascade' }),
		awardedAt: timestamptz('awarded_at').notNull().defaultNow(),
		evidence: jsonb('evidence').$type<Versioned>().notNull(),
		createdAt: createdAt()
	},
	(table) => [
		check('badge_award_badge', isOneOf(table.badge, badgeKinds)),
		check('badge_award_tier', sql`${table.tier} >= 1`),
		check('badge_award_evidence_schema_version', hasSchemaVersion(table.evidence)),
		unique('badge_award_unique')
			.on(table.userId, table.badge, table.tier, table.courseId)
			.nullsNotDistinct(),
		index('badge_award_user_idx').on(table.userId)
	]
);
