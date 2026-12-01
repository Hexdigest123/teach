import { createHash, randomBytes } from 'node:crypto';
import {
	invitationExpiresAt,
	invitationStatus,
	isEmailAddress,
	normaliseEmail,
	type BoardDay,
	type CourseMemberRole,
	type InvitationStatus
} from '@teach/core';
import { and, asc, count, eq, gte, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Db, Executor } from '../client';
import {
	attempt,
	boardMembership,
	course,
	courseInvitation,
	courseMember,
	enrollment,
	item,
	itemSkill,
	notificationSettings,
	reminderLog,
	skillState,
	user,
	xpEvent
} from '../schema';
import { recordAudit } from './audit';
import type { Actor } from './invitation';
import { rebuildStaleSkillStates } from './skill-state';

type AssignableRole = Exclude<CourseMemberRole, 'owner'>;

export type SharingErrorCode =
	| 'invalid_email'
	| 'already_member'
	| 'not_found'
	| 'accepted'
	| 'revoked'
	| 'expired'
	| 'wrong_account'
	| 'is_owner'
	| 'not_member';

/** Why an operation of sharing was refused. Routes map the code to a response. */
export class SharingError extends Error {
	constructor(readonly code: SharingErrorCode) {
		super(code);
		this.name = 'SharingError';
	}
}

const TOKEN_BYTES = 32;

export function hashCourseInvitationToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

// ---------------------------------------------------------------- invitations

/** An invitation as the rest of the app sees it: never with the hash of its token. */
export interface CourseInvitationRecord {
	id: string;
	courseId: string;
	email: string;
	role: AssignableRole;
	invitedBy: string | null;
	expiresAt: Date;
	acceptedAt: Date | null;
	revokedAt: Date | null;
	createdAt: Date;
	status: InvitationStatus;
}

const publicColumns = {
	id: courseInvitation.id,
	courseId: courseInvitation.courseId,
	email: courseInvitation.email,
	role: courseInvitation.role,
	invitedBy: courseInvitation.invitedBy,
	expiresAt: courseInvitation.expiresAt,
	acceptedAt: courseInvitation.acceptedAt,
	revokedAt: courseInvitation.revokedAt,
	createdAt: courseInvitation.createdAt
};

type PublicRow = Omit<CourseInvitationRecord, 'status'>;
const withStatus = (row: PublicRow, now: Date): CourseInvitationRecord => ({
	...row,
	status: invitationStatus(row, now)
});

/**
 * Invites an address into a course as editor or learner. Returns the invitation and its token,
 * which is kept nowhere else; the caller puts it into the link. An address that is a member already
 * is refused. A pending invitation of the same address to the same course is revoked in the same
 * transaction, so exactly one link works at a time.
 */
export async function createCourseInvitation(
	db: Db,
	input: { courseId: string; email: string; role: AssignableRole },
	actor: Actor,
	now: Date
): Promise<{ invitation: CourseInvitationRecord; token: string }> {
	const email = normaliseEmail(input.email);
	if (!isEmailAddress(email)) throw new SharingError('invalid_email');
	return db.transaction(async (tx) => {
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtext(${`course-invitation:${input.courseId}:${email}`}))`
		);
		const [member] = await tx
			.select({ id: user.id })
			.from(user)
			.innerJoin(courseMember, eq(courseMember.userId, user.id))
			.where(and(eq(user.email, email), eq(courseMember.courseId, input.courseId)))
			.limit(1);
		if (member) throw new SharingError('already_member');

		await tx
			.update(courseInvitation)
			.set({ revokedAt: now })
			.where(
				and(
					eq(courseInvitation.courseId, input.courseId),
					eq(courseInvitation.email, email),
					isNull(courseInvitation.acceptedAt),
					isNull(courseInvitation.revokedAt)
				)
			);

		const token = randomBytes(TOKEN_BYTES).toString('base64url');
		const [created] = await tx
			.insert(courseInvitation)
			.values({
				courseId: input.courseId,
				email,
				role: input.role,
				tokenHash: hashCourseInvitationToken(token),
				invitedBy: actor.id,
				expiresAt: invitationExpiresAt(now)
			})
			.returning(publicColumns);
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'course.invitation_create',
			entityType: 'course',
			entityId: input.courseId,
			detail: { invitation_id: created!.id, role: input.role },
			ipHash: actor.ipHash
		});
		return { invitation: withStatus(created!, now), token };
	});
}

/** The invitations of a course, newest first. */
export async function listCourseInvitations(
	db: Executor,
	courseId: string,
	now: Date
): Promise<CourseInvitationRecord[]> {
	const rows = await db
		.select(publicColumns)
		.from(courseInvitation)
		.where(eq(courseInvitation.courseId, courseId))
		.orderBy(sql`${courseInvitation.createdAt} desc`);
	return rows.map((row) => withStatus(row, now));
}

export interface CourseInvitationView extends CourseInvitationRecord {
	courseTitle: string;
	inviterName: string | null;
}

/** The invitation behind a link, with the course and the person who invited. */
export async function findCourseInvitationByToken(
	db: Executor,
	token: string,
	now: Date
): Promise<CourseInvitationView | undefined> {
	const [row] = await db
		.select({
			...publicColumns,
			courseTitle: course.title,
			inviterName: user.name
		})
		.from(courseInvitation)
		.innerJoin(course, and(eq(course.id, courseInvitation.courseId), isNull(course.deletedAt)))
		.leftJoin(user, eq(user.id, courseInvitation.invitedBy))
		.where(eq(courseInvitation.tokenHash, hashCourseInvitationToken(token)))
		.limit(1);
	return row && { ...row, status: invitationStatus(row, now) };
}

/** Withdraws a pending invitation of the course. */
export async function revokeCourseInvitation(
	db: Db,
	courseId: string,
	invitationId: string,
	actor: Actor,
	now: Date
): Promise<void> {
	await db.transaction(async (tx) => {
		const [row] = await tx
			.update(courseInvitation)
			.set({ revokedAt: now })
			.where(
				and(
					eq(courseInvitation.id, invitationId),
					eq(courseInvitation.courseId, courseId),
					isNull(courseInvitation.acceptedAt),
					isNull(courseInvitation.revokedAt)
				)
			)
			.returning({ id: courseInvitation.id });
		if (!row) throw new SharingError('not_found');
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'course.invitation_revoke',
			entityType: 'course',
			entityId: courseId,
			detail: { invitation_id: invitationId },
			ipHash: actor.ipHash
		});
	});
}

/**
 * Accepts the invitation as the signed-in person. Only the person whose address the invitation was
 * made for may accept it; anyone else gets `wrong_account`. The person joins with the role and an
 * enrolment of their own. Accepting twice, or after it ended, is refused.
 */
export async function acceptCourseInvitation(
	db: Db,
	token: string,
	person: { id: string; email: string },
	now: Date,
	ipHash?: string
): Promise<{ courseId: string; role: AssignableRole }> {
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select()
			.from(courseInvitation)
			.innerJoin(course, and(eq(course.id, courseInvitation.courseId), isNull(course.deletedAt)))
			.where(eq(courseInvitation.tokenHash, hashCourseInvitationToken(token)))
			.for('update', { of: courseInvitation })
			.limit(1);
		if (!row) throw new SharingError('not_found');
		const found = row.course_invitation;
		const status = invitationStatus(found, now);
		if (status === 'accepted') throw new SharingError('accepted');
		if (status === 'revoked') throw new SharingError('revoked');
		if (status === 'expired') throw new SharingError('expired');
		if (found.email !== normaliseEmail(person.email)) throw new SharingError('wrong_account');

		await tx
			.insert(courseMember)
			.values({ courseId: found.courseId, userId: person.id, role: found.role })
			.onConflictDoNothing();
		await tx
			.insert(enrollment)
			.values({ courseId: found.courseId, userId: person.id })
			.onConflictDoNothing();
		await tx
			.update(courseInvitation)
			.set({ acceptedAt: now })
			.where(eq(courseInvitation.id, found.id));
		await recordAudit(tx, {
			actorId: person.id,
			action: 'course.invitation_accept',
			entityType: 'course',
			entityId: found.courseId,
			detail: { invitation_id: found.id, role: found.role },
			ipHash
		});
		return { courseId: found.courseId, role: found.role };
	});
}

// -------------------------------------------------------------------- members

export interface CourseMemberEntry {
	userId: string;
	name: string;
	email: string;
	role: CourseMemberRole;
	joinedAt: Date;
}

/** The members of a course, the owner first. For the owner's page: names, addresses and roles only. */
export async function listCourseMembers(
	db: Executor,
	courseId: string
): Promise<CourseMemberEntry[]> {
	const rows = await db
		.select({
			userId: user.id,
			name: user.name,
			email: user.email,
			role: courseMember.role,
			joinedAt: courseMember.createdAt
		})
		.from(courseMember)
		.innerJoin(user, eq(user.id, courseMember.userId))
		.where(eq(courseMember.courseId, courseId))
		.orderBy(asc(courseMember.createdAt), asc(user.id));
	return rows.sort((a, b) => Number(b.role === 'owner') - Number(a.role === 'owner'));
}

/** Changes the role of a member who is not the owner. */
export async function changeMemberRole(
	db: Db,
	courseId: string,
	userId: string,
	role: AssignableRole,
	actor: Actor
): Promise<void> {
	await db.transaction(async (tx) => {
		const [row] = await tx
			.update(courseMember)
			.set({ role })
			.where(
				and(
					eq(courseMember.courseId, courseId),
					eq(courseMember.userId, userId),
					ne(courseMember.role, 'owner')
				)
			)
			.returning({ userId: courseMember.userId });
		if (!row) throw new SharingError('not_member');
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'course.member_role',
			entityType: 'course',
			entityId: courseId,
			detail: { member_id: userId, role },
			ipHash: actor.ipHash
		});
	});
}

/**
 * Removes a member who is not the owner, or lets one leave. Their place on the board goes at the
 * same moment. Their own learning data stays theirs and is not deleted.
 */
export async function removeMember(
	db: Db,
	courseId: string,
	userId: string,
	actor: Actor,
	action: 'course.member_remove' | 'course.member_leave' = 'course.member_remove'
): Promise<void> {
	await db.transaction(async (tx) => {
		const [row] = await tx
			.delete(courseMember)
			.where(
				and(
					eq(courseMember.courseId, courseId),
					eq(courseMember.userId, userId),
					ne(courseMember.role, 'owner')
				)
			)
			.returning({ userId: courseMember.userId });
		if (!row) throw new SharingError('not_member');
		await tx
			.delete(boardMembership)
			.where(and(eq(boardMembership.courseId, courseId), eq(boardMembership.userId, userId)));
		await recordAudit(tx, {
			actorId: actor.id,
			action,
			entityType: 'course',
			entityId: courseId,
			detail: { member_id: userId },
			ipHash: actor.ipHash
		});
	});
}

/** Whether the course has more than one member: the board and the member page matter then. */
export async function isSharedCourse(db: Executor, courseId: string): Promise<boolean> {
	const [row] = await db
		.select({ total: count() })
		.from(courseMember)
		.where(eq(courseMember.courseId, courseId));
	return (row?.total ?? 0) > 1;
}

// ---------------------------------------------------------------------- board

export async function isOnBoard(db: Executor, courseId: string, userId: string): Promise<boolean> {
	const [row] = await db
		.select({ userId: boardMembership.userId })
		.from(boardMembership)
		.where(and(eq(boardMembership.courseId, courseId), eq(boardMembership.userId, userId)))
		.limit(1);
	return row !== undefined;
}

/** Joins the board of a course the person is a member of; joining twice changes nothing. */
export async function joinBoard(db: Db, courseId: string, userId: string): Promise<void> {
	await db.transaction(async (tx) => {
		const [member] = await tx
			.select({ userId: courseMember.userId })
			.from(courseMember)
			.where(and(eq(courseMember.courseId, courseId), eq(courseMember.userId, userId)))
			.limit(1);
		if (!member) throw new SharingError('not_member');
		await tx.insert(boardMembership).values({ courseId, userId }).onConflictDoNothing();
	});
}

/** Leaves the board at once: the row is deleted, and the next read of the board no longer has the person. */
export async function leaveBoard(db: Executor, courseId: string, userId: string): Promise<void> {
	await db
		.delete(boardMembership)
		.where(and(eq(boardMembership.courseId, courseId), eq(boardMembership.userId, userId)));
}

export interface BoardInputRow {
	userId: string;
	name: string;
	days: BoardDay[];
}

/**
 * What the board is built from: the people who joined and are still members, with their XP events
 * of this course on the local days from `from` on. People who did not join are not read at all.
 */
export async function loadBoardInputs(
	db: Executor,
	courseId: string,
	from: string,
	to: string
): Promise<BoardInputRow[]> {
	const people = await db
		.select({ userId: user.id, name: user.name })
		.from(boardMembership)
		.innerJoin(
			courseMember,
			and(
				eq(courseMember.courseId, boardMembership.courseId),
				eq(courseMember.userId, boardMembership.userId)
			)
		)
		.innerJoin(user, eq(user.id, boardMembership.userId))
		.where(eq(boardMembership.courseId, courseId));
	if (people.length === 0) return [];
	const events = await db
		.select({
			userId: xpEvent.userId,
			day: xpEvent.localDay,
			xp: sql<number>`sum(${xpEvent.xp})::int`
		})
		.from(xpEvent)
		.where(
			and(
				eq(xpEvent.courseId, courseId),
				inArray(
					xpEvent.userId,
					people.map((person) => person.userId)
				),
				gte(xpEvent.localDay, from),
				lte(xpEvent.localDay, to)
			)
		)
		.groupBy(xpEvent.userId, xpEvent.localDay);
	return people.map((person) => ({
		...person,
		days: events
			.filter((event) => event.userId === person.userId)
			.map((event) => ({ day: event.day, xp: event.xp }))
	}));
}

// ------------------------------------------------------------ item statistics

/** Fewer answers than this are not shown: with so few, a row could be one person. */
export const MIN_STATISTICS_ANSWERS = 3;

export interface ItemStatistic {
	itemId: string;
	skillId: string | null;
	promptMd: string;
	/** Null while fewer than `MIN_STATISTICS_ANSWERS` answers exist. */
	answers: number | null;
	correctRate: number | null;
	medianSeconds: number | null;
}

/**
 * Aggregate statistics per item of one course: how often it was answered, how often correctly and
 * the median time. Counts over every member's resolved answers, and nothing of any one person:
 * no person, no answer, no time of a single attempt leaves this function.
 */
export async function itemStatistics(db: Executor, courseId: string): Promise<ItemStatistic[]> {
	const rows = await db
		.select({
			itemId: item.id,
			promptMd: item.promptMd,
			skillId: sql<
				string | null
			>`(select ${itemSkill.skillId} from ${itemSkill} where ${itemSkill.itemId} = ${item.id} and ${itemSkill.role} = 'primary' limit 1)`,
			answers: sql<number>`count(${attempt.id}) filter (where ${attempt.outcome} <> 'pending')::int`,
			correct: sql<number>`count(${attempt.id}) filter (where ${attempt.outcome} = 'correct')::int`,
			medianMs: sql<
				number | null
			>`percentile_cont(0.5) within group (order by ${attempt.durationMs}) filter (where ${attempt.outcome} <> 'pending')`
		})
		.from(item)
		.leftJoin(attempt, and(eq(attempt.itemId, item.id), eq(attempt.courseId, item.courseId)))
		.where(eq(item.courseId, courseId))
		.groupBy(item.id)
		.orderBy(asc(item.id));
	return rows.map((row) => {
		const enough = row.answers >= MIN_STATISTICS_ANSWERS;
		return {
			itemId: row.itemId,
			skillId: row.skillId,
			promptMd: row.promptMd,
			answers: enough ? row.answers : null,
			correctRate: enough ? row.correct / row.answers : null,
			medianSeconds: enough && row.medianMs !== null ? Math.round(row.medianMs / 1000) : null
		};
	});
}

// ------------------------------------------------------------------ reminders

export interface NotificationSettingsRecord {
	dailyReminder: boolean;
	reminderMinute: number;
}

export const defaultNotificationSettings: NotificationSettingsRecord = {
	dailyReminder: true,
	reminderMinute: 18 * 60
};

export async function getNotificationSettings(
	db: Executor,
	userId: string
): Promise<NotificationSettingsRecord> {
	const [row] = await db
		.select({
			dailyReminder: notificationSettings.dailyReminder,
			reminderMinute: notificationSettings.reminderMinute
		})
		.from(notificationSettings)
		.where(eq(notificationSettings.userId, userId))
		.limit(1);
	return row ?? defaultNotificationSettings;
}

export async function setNotificationSettings(
	db: Executor,
	userId: string,
	settings: NotificationSettingsRecord
): Promise<void> {
	await db
		.insert(notificationSettings)
		.values({ userId, ...settings })
		.onConflictDoUpdate({ target: notificationSettings.userId, set: settings });
}

/** Switches the daily reminder off, whatever the time was. Used by the link in the mail. */
export async function disableDailyReminder(db: Executor, userId: string): Promise<boolean> {
	const [exists] = await db.select({ id: user.id }).from(user).where(eq(user.id, userId)).limit(1);
	if (!exists) return false;
	await db
		.insert(notificationSettings)
		.values({ userId, dailyReminder: false })
		.onConflictDoUpdate({
			target: notificationSettings.userId,
			set: { dailyReminder: false }
		});
	return true;
}

export interface ReminderCandidate {
	userId: string;
	name: string;
	email: string;
	locale: 'de' | 'en';
	timeZone: string;
	reminderMinute: number;
	/** The local day of the last reminder, or null. */
	lastSentDay: string | null;
	/** Checks due now in the courses with reminders on. */
	dueCount: number;
	/** The first course with something due, for the mail's link. */
	courseId: string;
}

/**
 * The people with something due, who have the daily reminder on. A check is due when a skill of a
 * course the person belongs to, with reminders on, is in review and its date has passed, and the
 * skill has an active item. The query counts and reads nothing else of the person. Skill states of
 * another policy version than their course's are rebuilt first, as every reader of them does.
 */
export async function listReminderCandidates(
	db: Executor,
	now: Date
): Promise<ReminderCandidate[]> {
	await rebuildStaleSkillStates(db);
	const due = await db
		.select({
			userId: skillState.userId,
			courseId: skillState.courseId,
			due: count()
		})
		.from(skillState)
		.innerJoin(
			courseMember,
			and(
				eq(courseMember.courseId, skillState.courseId),
				eq(courseMember.userId, skillState.userId)
			)
		)
		.innerJoin(
			enrollment,
			and(
				eq(enrollment.courseId, skillState.courseId),
				eq(enrollment.userId, skillState.userId),
				eq(enrollment.reminders, true)
			)
		)
		.innerJoin(
			course,
			and(
				eq(course.id, skillState.courseId),
				isNull(course.deletedAt),
				ne(course.status, 'archived')
			)
		)
		.where(
			and(
				inArray(skillState.status, ['provisional', 'consolidating', 'mastered']),
				isNotNull(skillState.dueAt),
				lte(skillState.dueAt, now),
				sql`exists (select 1 from ${itemSkill} join ${item} on ${item.id} = ${itemSkill.itemId} where ${itemSkill.skillId} = ${skillState.skillId} and ${item.status} = 'active')`
			)
		)
		.groupBy(skillState.userId, skillState.courseId);
	if (due.length === 0) return [];

	const ids = [...new Set(due.map((row) => row.userId))];
	const people = await db
		.select({
			userId: user.id,
			name: user.name,
			email: user.email,
			locale: user.locale,
			timeZone: user.timeZone,
			dailyReminder: notificationSettings.dailyReminder,
			reminderMinute: notificationSettings.reminderMinute
		})
		.from(user)
		.leftJoin(notificationSettings, eq(notificationSettings.userId, user.id))
		.where(inArray(user.id, ids));
	const last = await db
		.select({ userId: reminderLog.userId, day: sql<string>`max(${reminderLog.localDay})::text` })
		.from(reminderLog)
		.where(inArray(reminderLog.userId, ids))
		.groupBy(reminderLog.userId);
	const lastByUser = new Map(last.map((row) => [row.userId, row.day]));

	const candidates: ReminderCandidate[] = [];
	for (const person of people) {
		if (person.dailyReminder === false) continue;
		const own = due.filter((row) => row.userId === person.userId);
		const first = own[0];
		if (!first) continue;
		candidates.push({
			userId: person.userId,
			name: person.name,
			email: person.email,
			locale: person.locale,
			timeZone: person.timeZone,
			reminderMinute: person.reminderMinute ?? defaultNotificationSettings.reminderMinute,
			lastSentDay: lastByUser.get(person.userId) ?? null,
			dueCount: own.reduce((sum, row) => sum + row.due, 0),
			courseId: first.courseId
		});
	}
	return candidates;
}

/**
 * Claims the reminder of a local day: true for the one caller that wrote the row, false when the
 * day has its reminder already. The mail is sent only after a true.
 */
export async function claimReminder(
	db: Executor,
	userId: string,
	localDay: string,
	dueCount: number
): Promise<boolean> {
	const rows = await db
		.insert(reminderLog)
		.values({ userId, localDay, dueCount })
		.onConflictDoNothing()
		.returning({ id: reminderLog.id });
	return rows.length > 0;
}

export async function confirmReminder(db: Executor, userId: string, localDay: string, now: Date) {
	await db
		.update(reminderLog)
		.set({ sentAt: now })
		.where(and(eq(reminderLog.userId, userId), eq(reminderLog.localDay, localDay)));
}

/** Gives the day's claim back after the mail was not accepted, so that a retry can send it. */
export async function releaseReminder(db: Executor, userId: string, localDay: string) {
	await db
		.delete(reminderLog)
		.where(
			and(
				eq(reminderLog.userId, userId),
				eq(reminderLog.localDay, localDay),
				isNull(reminderLog.sentAt)
			)
		);
}
