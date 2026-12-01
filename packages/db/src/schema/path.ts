import { pathPassKinds, unitSources, type PathPassKind, type UnitSource } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	check,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, timestamptz } from './columns';
import { course, skill } from './course';
import { studySession } from './learning';
import { user } from './user';

/**
 * A named group of skills of a course, a stretch of the lesson path. `position` counts from 1;
 * `source` says whether the factory's model grouped them or `deriveUnits` did. The units of a
 * course are replaced as a whole (`replaceUnits`).
 */
export const unit = pgTable(
	'unit',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		position: integer('position').notNull(),
		title: text('title').notNull(),
		summary: text('summary'),
		source: text('source').$type<UnitSource>().notNull(),
		createdAt: createdAt()
	},
	(table) => [
		unique('unit_course_position_unique').on(table.courseId, table.position),
		check('unit_position', sql`${table.position} >= 1`),
		check('unit_title', sql`length(btrim(${table.title})) > 0`),
		check('unit_source', isOneOf(table.source, unitSources))
	]
);

/**
 * A skill of a unit, at its place in the path (`position` from 1, one skill per place). A skill is
 * in at most one unit of its course: the table cannot say so (the course is on the unit), so
 * `replaceUnits`, the only writer, refuses a skill named twice. The index finds the unit of a skill.
 */
export const unitSkill = pgTable(
	'unit_skill',
	{
		unitId: uuid('unit_id')
			.notNull()
			.references(() => unit.id, { onDelete: 'cascade' }),
		skillId: uuid('skill_id')
			.notNull()
			.references(() => skill.id, { onDelete: 'cascade' }),
		position: integer('position').notNull()
	},
	(table) => [
		primaryKey({ columns: [table.unitId, table.skillId] }),
		unique('unit_skill_unit_position_unique').on(table.unitId, table.position),
		check('unit_skill_position', sql`${table.position} >= 1`),
		index('unit_skill_skill_idx').on(table.skillId)
	]
);

/**
 * A node of the lesson path a learner has passed, by its stable key (`skill:<id>:intro`,
 * `unit:<id>:review`, ...). Learner data: kept when the course is regrouped, so a pass of a skill
 * node survives; a pass of a unit node whose unit is gone matches nothing. `session_id` is the
 * session that passed it, if one did.
 */
export const pathPass = pgTable(
	'path_pass',
	{
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		nodeKey: text('node_key').notNull(),
		kind: text('kind').$type<PathPassKind>().notNull(),
		sessionId: uuid('session_id').references(() => studySession.id, { onDelete: 'set null' }),
		passedAt: timestamptz('passed_at').notNull().defaultNow()
	},
	(table) => [
		primaryKey({ columns: [table.userId, table.courseId, table.nodeKey] }),
		check('path_pass_kind', isOneOf(table.kind, pathPassKinds)),
		index('path_pass_session_idx').on(table.sessionId)
	]
);
