import {
	invitationCourseRoles,
	userRoles,
	type InvitationCourseRole,
	type UserRole
} from '@teach/core';
import { sql } from 'drizzle-orm';
import { check, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, timestamptz, updatedAt } from './columns';
import { user } from './user';

/**
 * An admin's offer of an account to one address. Accepting it creates the
 * account; nothing else does. The link carries a random token, and only the
 * SHA-256 hash of it (as hex) is stored, so the token cannot be read back.
 *
 * At most one invitation per address is pending, that is neither accepted nor
 * revoked. An expired one still counts as pending until it is revoked or sent
 * again; the status shown to people is computed from the dates.
 *
 * `course_id` and `course_role` name the course the person joins on accepting.
 * They are plain columns until the table `course` exists.
 */
export const invitation = pgTable(
	'invitation',
	{
		id: id(),
		email: text('email').notNull(),
		role: text('role').$type<UserRole>().notNull(),
		tokenHash: text('token_hash').notNull().unique(),
		/** Null when the system itself invited, as at the bootstrap of the first admin. */
		invitedBy: uuid('invited_by').references(() => user.id, { onDelete: 'set null' }),
		expiresAt: timestamptz('expires_at').notNull(),
		acceptedAt: timestamptz('accepted_at'),
		revokedAt: timestamptz('revoked_at'),
		courseId: uuid('course_id'),
		courseRole: text('course_role').$type<InvitationCourseRole>(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('invitation_email_normalised', sql`${table.email} = lower(btrim(${table.email}))`),
		check('invitation_role', isOneOf(table.role, userRoles)),
		check(
			'invitation_course_role',
			sql`${table.courseRole} is null or ${isOneOf(table.courseRole, invitationCourseRoles)}`
		),
		check('invitation_course', sql`(${table.courseId} is null) = (${table.courseRole} is null)`),
		check('invitation_closed_once', sql`${table.acceptedAt} is null or ${table.revokedAt} is null`),
		uniqueIndex('invitation_pending_email_idx')
			.on(table.email)
			.where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`)
	]
);
