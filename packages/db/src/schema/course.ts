import {
	courseStatuses,
	locales,
	skillKinds,
	skillStatuses,
	targetLevels,
	type CourseStatus,
	type Locale,
	type SkillKind,
	type SkillStatus,
	type TargetLevel
} from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	check,
	doublePrecision,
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
import { policy } from './policy';
import { user } from './user';

/**
 * A course: the unit that owns skills, templates and items. Deleting it removes its content.
 * The owner is kept (the foreign key refuses to delete a user who still owns a course), because
 * a course may have other members; ownership is handed over first.
 *
 * Minimal until M4: members, sources and enrolment come with the milestones that need them.
 * `policy_version` is the policy the course's learners are judged under.
 */
export const course = pgTable(
	'course',
	{
		id: id(),
		ownerId: uuid('owner_id')
			.notNull()
			.references(() => user.id),
		title: text('title').notNull(),
		subject: text('subject').notNull().default(''),
		locale: text('locale').$type<Locale>().notNull().default('de'),
		status: text('status').$type<CourseStatus>().notNull().default('draft'),
		policyVersion: integer('policy_version')
			.notNull()
			.default(2)
			.references(() => policy.version),
		deletedAt: timestamptz('deleted_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('course_title', sql`length(btrim(${table.title})) > 0`),
		check('course_locale', isOneOf(table.locale, locales)),
		check('course_status', isOneOf(table.status, courseStatuses)),
		index('course_owner_idx').on(table.ownerId)
	]
);

/** What the pipeline recorded about where a skill came from: the ids of the source chunks. */
export interface SkillOrigin extends Versioned {
	chunk_ids: string[];
}

/**
 * The smallest unit the app teaches, checks and schedules. Unique by `slug` inside its course.
 * `exam_weight` is the share of old-exam points that involve the skill, between 0 and 1.
 */
export const skill = pgTable(
	'skill',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		slug: text('slug').notNull(),
		name: text('name').notNull(),
		descriptionMd: text('description_md').notNull().default(''),
		kind: text('kind').$type<SkillKind>().notNull().default('procedural'),
		targetLevel: text('target_level').$type<TargetLevel>().notNull().default('apply'),
		examWeight: doublePrecision('exam_weight').notNull().default(0),
		status: text('status').$type<SkillStatus>().notNull().default('draft'),
		origin: jsonb('origin')
			.$type<SkillOrigin>()
			.notNull()
			.default(sql`'{"schema_version": 1, "chunk_ids": []}'::jsonb`),
		promptVersion: text('prompt_version'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('skill_course_slug_unique').on(table.courseId, table.slug),
		check('skill_slug', sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
		check('skill_name', sql`length(btrim(${table.name})) > 0`),
		check('skill_kind', isOneOf(table.kind, skillKinds)),
		check('skill_target_level', isOneOf(table.targetLevel, targetLevels)),
		check('skill_exam_weight', sql`${table.examWeight} >= 0 and ${table.examWeight} <= 1`),
		check('skill_status', isOneOf(table.status, skillStatuses)),
		check('skill_origin_schema_version', hasSchemaVersion(table.origin))
	]
);
