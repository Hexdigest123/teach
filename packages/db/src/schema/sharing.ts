import { assignableRoles, type CourseMemberRole } from '@teach/core';
import { sql } from 'drizzle-orm';
import {
	boolean,
	check,
	date,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, timestamptz, updatedAt } from './columns';
import { course } from './course';
import { user } from './user';

/**
 * A course owner's offer of a place in the course to one address. The person must already have an
 * account: the offer is accepted by someone who is signed in with that address. The link carries a
 * random token; only its SHA-256 hash (hex) is stored. At most one offer per course and address is
 * pending, that is neither accepted nor revoked.
 */
export const courseInvitation = pgTable(
	'course_invitation',
	{
		id: id(),
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		email: text('email').notNull(),
		role: text('role').$type<Exclude<CourseMemberRole, 'owner'>>().notNull(),
		tokenHash: text('token_hash').notNull().unique(),
		invitedBy: uuid('invited_by').references(() => user.id, { onDelete: 'set null' }),
		expiresAt: timestamptz('expires_at').notNull(),
		acceptedAt: timestamptz('accepted_at'),
		revokedAt: timestamptz('revoked_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('course_invitation_email_normalised', sql`${table.email} = lower(btrim(${table.email}))`),
		check('course_invitation_role', isOneOf(table.role, assignableRoles)),
		check(
			'course_invitation_closed_once',
			sql`${table.acceptedAt} is null or ${table.revokedAt} is null`
		),
		uniqueIndex('course_invitation_pending_idx')
			.on(table.courseId, table.email)
			.where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
		index('course_invitation_email_idx').on(table.email)
	]
);

/**
 * One person's mail settings. No row means the defaults: the daily reminder is on, at 18:00 on the
 * clock of the person's time zone. `reminder_minute` counts minutes after local midnight.
 */
export const notificationSettings = pgTable(
	'notification_settings',
	{
		userId: uuid('user_id')
			.primaryKey()
			.references(() => user.id, { onDelete: 'cascade' }),
		dailyReminder: boolean('daily_reminder').notNull().default(true),
		reminderMinute: integer('reminder_minute').notNull().default(1080),
		updatedAt: updatedAt()
	},
	(table) => [
		check('notification_settings_minute', sql`${table.reminderMinute} between 0 and 1439`)
	]
);

/** Who joined the weekly board of a shared course. Leaving deletes the row. */
export const boardMembership = pgTable(
	'board_membership',
	{
		courseId: uuid('course_id')
			.notNull()
			.references(() => course.id, { onDelete: 'cascade' }),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		joinedAt: timestamptz('joined_at').notNull().defaultNow()
	},
	(table) => [
		primaryKey({ columns: [table.courseId, table.userId] }),
		index('board_membership_user_idx').on(table.userId)
	]
);

/**
 * A reminder that was sent, or is being sent: one per person and local day. The row is written
 * before the mail, so two workers cannot both send the reminder of a day; a mail that fails
 * removes it again.
 */
export const reminderLog = pgTable(
	'reminder_log',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		localDay: date('local_day', { mode: 'string' }).notNull(),
		dueCount: integer('due_count').notNull(),
		sentAt: timestamptz('sent_at'),
		createdAt: createdAt()
	},
	(table) => [
		uniqueIndex('reminder_log_user_day_idx').on(table.userId, table.localDay),
		check('reminder_log_due', sql`${table.dueCount} > 0`)
	]
);
