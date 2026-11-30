import { createHash, randomBytes } from 'node:crypto';
import {
	invitationExpiresAt,
	invitationStatus,
	isEmailAddress,
	normaliseDisplayName,
	normaliseEmail,
	type InvitationCourseRole,
	type InvitationStatus,
	type Locale,
	type UserRole
} from '@teach/core';
import {
	and,
	asc,
	count,
	desc,
	eq,
	gt,
	ilike,
	isNotNull,
	isNull,
	like,
	lt,
	lte,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import type { Executor } from '../client';
import { invitation, user } from '../schema';
import { recordAudit } from './audit';
import { violatedConstraint } from './errors';
import { containsPattern, isUuid } from './search';
import { placePage, type TablePage, type TableRequest } from './table';

/** Why an operation on an invitation was refused. Routes map the code to a response. */
export type InvitationErrorCode =
	| 'invalid_email'
	/** The address has an account already. */
	| 'account_exists'
	| 'not_found'
	| 'accepted'
	| 'revoked'
	| 'expired';

export class InvitationError extends Error {
	readonly code: InvitationErrorCode;

	constructor(code: InvitationErrorCode) {
		super(`Invitation refused: ${code}`);
		this.name = 'InvitationError';
		this.code = code;
	}
}

/** Who did something, for the audit log. The actor is null for the system itself. */
export interface Actor {
	id: string | null;
	ipHash?: string;
}

// Every column but the hash of the token. A new column is not exposed until it is listed here.
const publicColumns = {
	id: invitation.id,
	email: invitation.email,
	role: invitation.role,
	invitedBy: invitation.invitedBy,
	expiresAt: invitation.expiresAt,
	acceptedAt: invitation.acceptedAt,
	revokedAt: invitation.revokedAt,
	courseId: invitation.courseId,
	courseRole: invitation.courseRole,
	createdAt: invitation.createdAt,
	updatedAt: invitation.updatedAt
};

type InvitationRow = Omit<typeof invitation.$inferSelect, 'tokenHash'>;

/** An invitation as the rest of the app sees it: never with the hash of its token. */
export type InvitationRecord = InvitationRow & { status: InvitationStatus };

function withStatus(row: InvitationRow, now: Date): InvitationRecord {
	return { ...row, status: invitationStatus(row, now) };
}

const TOKEN_BYTES = 32;

/** The form in which a token is stored: SHA-256 as lower-case hex. */
export function hashInvitationToken(token: string): string {
	return createHash('sha256').update(token).digest('hex');
}

function newToken(): { token: string; tokenHash: string } {
	// 256 bits, URL-safe. The token is shown once; only its hash is kept.
	const token = randomBytes(TOKEN_BYTES).toString('base64url');
	return { token, tokenHash: hashInvitationToken(token) };
}

export interface NewInvitation {
	email: string;
	role: UserRole;
	/** Both or neither. Nothing joins the course yet, because `course` does not exist. */
	courseId?: string;
	courseRole?: InvitationCourseRole;
}

/**
 * Invites an address. Returns the invitation and its token, which is not kept
 * anywhere else and cannot be read again; the caller puts it into the link.
 *
 * An address that has an account is refused (`account_exists`). An address
 * with a pending invitation, even an expired one, gets the new invitation
 * instead: the earlier one is revoked in the same transaction, so exactly one
 * link works at any time and the earlier link stops working at once. Creating
 * invitations for one address is serialised, so two admins cannot end up with
 * two valid links.
 */
export async function createInvitation(
	db: Executor,
	input: NewInvitation,
	actor: Actor,
	now: Date
): Promise<{ invitation: InvitationRecord; token: string }> {
	const email = normaliseEmail(input.email);
	if (!isEmailAddress(email)) throw new InvitationError('invalid_email');

	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`invitation:${email}`}))`);

		const [existing] = await tx
			.select({ id: user.id })
			.from(user)
			.where(eq(user.email, email))
			.limit(1);
		if (existing) throw new InvitationError('account_exists');

		const superseded = await tx
			.update(invitation)
			.set({ revokedAt: now })
			.where(
				and(
					eq(invitation.email, email),
					isNull(invitation.acceptedAt),
					isNull(invitation.revokedAt)
				)
			)
			.returning({ id: invitation.id });
		for (const { id } of superseded) {
			await recordAudit(tx, {
				actorId: actor.id,
				action: 'invitation.revoke',
				entityType: 'invitation',
				entityId: id,
				detail: { reason: 'superseded' },
				ipHash: actor.ipHash
			});
		}

		const { token, tokenHash } = newToken();
		const [created] = await tx
			.insert(invitation)
			.values({
				email,
				role: input.role,
				tokenHash,
				invitedBy: actor.id,
				expiresAt: invitationExpiresAt(now),
				courseId: input.courseId,
				courseRole: input.courseRole
			})
			.returning(publicColumns);
		if (!created) throw new Error('The invitation was not stored');

		await recordAudit(tx, {
			actorId: actor.id,
			action: 'invitation.create',
			entityType: 'invitation',
			entityId: created.id,
			detail: { role: created.role, expires_at: created.expiresAt.toISOString() },
			ipHash: actor.ipHash
		});
		return { invitation: withStatus(created, now), token };
	});
}

/** The invitation a link belongs to, with its status at `now`. */
export async function findInvitationByToken(
	db: Executor,
	token: string,
	now: Date
): Promise<InvitationRecord | undefined> {
	const [row] = await db
		.select(publicColumns)
		.from(invitation)
		.where(eq(invitation.tokenHash, hashInvitationToken(token)))
		.limit(1);
	return row && withStatus(row, now);
}

/** The invitation of an address that can still be accepted at `now`, if there is one. */
export async function findPendingInvitation(
	db: Executor,
	email: string,
	now: Date
): Promise<InvitationRecord | undefined> {
	const rows = await db
		.select(publicColumns)
		.from(invitation)
		.where(
			and(
				eq(invitation.email, normaliseEmail(email)),
				isNull(invitation.acceptedAt),
				isNull(invitation.revokedAt)
			)
		);
	return rows.map((row) => withStatus(row, now)).find((row) => row.status === 'pending');
}

/** Newest first. */
export async function listInvitations(
	db: Executor,
	now: Date,
	limit = 200
): Promise<InvitationRecord[]> {
	const rows = await db
		.select(publicColumns)
		.from(invitation)
		.orderBy(desc(invitation.id))
		.limit(limit);
	return rows.map((row) => withStatus(row, now));
}

export interface InvitationListFilter {
	/** Only invitations in this state. */
	status?: InvitationStatus;
	/** Only addresses that contain this text, in any case. */
	search?: string;
	/** The `nextCursor` of the page before; the page that follows it. */
	cursor?: string;
	/** Defaults to 25. */
	limit?: number;
}

/** An invitation with the person who sent it; null for the system, or when their account is gone. */
export interface InvitationListItem extends InvitationRecord {
	inviter: { id: string; name: string; email: string } | null;
}

export interface InvitationPage {
	items: InvitationListItem[];
	/** Pass as `cursor` for the next page; null on the last page. */
	nextCursor: string | null;
}

const DEFAULT_PAGE_SIZE = 25;

function statusCondition(status: InvitationStatus, now: Date): SQL | undefined {
	switch (status) {
		case 'accepted':
			return isNotNull(invitation.acceptedAt);
		case 'revoked':
			return isNotNull(invitation.revokedAt);
		case 'pending':
			return and(
				isNull(invitation.acceptedAt),
				isNull(invitation.revokedAt),
				gt(invitation.expiresAt, now)
			);
		case 'expired':
			return and(
				isNull(invitation.acceptedAt),
				isNull(invitation.revokedAt),
				lte(invitation.expiresAt, now)
			);
	}
}

/**
 * One page of invitations, newest first, for the admin's table. The cursor is
 * the id of the last row of the page before: identifiers are time-ordered, so
 * the pages stay the same while invitations are added at the top. A cursor
 * that is not an identifier gives the first page.
 */
export async function listInvitationPage(
	db: Executor,
	filter: InvitationListFilter,
	now: Date
): Promise<InvitationPage> {
	const limit = filter.limit ?? DEFAULT_PAGE_SIZE;
	const search = filter.search === undefined ? '' : normaliseEmail(filter.search);
	const conditions = [
		filter.status === undefined ? undefined : statusCondition(filter.status, now),
		// Addresses are stored in lower case, so a plain LIKE finds any case.
		search === '' ? undefined : like(invitation.email, containsPattern(search)),
		filter.cursor === undefined || !isUuid(filter.cursor)
			? undefined
			: lt(invitation.id, filter.cursor)
	];

	const rows = await db
		.select({ ...publicColumns, inviter: { id: user.id, name: user.name, email: user.email } })
		.from(invitation)
		.leftJoin(user, eq(user.id, invitation.invitedBy))
		.where(and(...conditions))
		.orderBy(desc(invitation.id))
		.limit(limit + 1);

	const page = rows.slice(0, limit);
	const last = page.at(-1);
	return {
		items: page.map((row) => ({ ...withStatus(row, now), inviter: row.inviter })),
		nextCursor: rows.length > limit && last !== undefined ? last.id : null
	};
}

/** The columns of the invitation table that it can be ordered by. */
export const invitationSorts = [
	'email',
	'role',
	'status',
	'invitedBy',
	'createdAt',
	'expiresAt'
] as const;
export type InvitationSort = (typeof invitationSorts)[number];

export interface InvitationTableFilter extends TableRequest<InvitationSort> {
	/** Only invitations in this state. */
	status?: InvitationStatus;
	/** Only invitations for this role. */
	role?: UserRole;
}

/**
 * A page of invitations for the admin's table, ordered, searched, filtered and
 * cut in the database. The search looks in the address and in the name and the
 * address of whoever sent the invitation. Newest first unless it is told
 * otherwise; the identifier breaks every tie.
 */
export async function queryInvitationTable(
	db: Executor,
	filter: InvitationTableFilter,
	now: Date
): Promise<TablePage<InvitationListItem>> {
	const search = filter.search === undefined ? '' : filter.search.trim();
	const where = and(
		filter.status === undefined ? undefined : statusCondition(filter.status, now),
		filter.role === undefined ? undefined : eq(invitation.role, filter.role),
		search === ''
			? undefined
			: or(
					// Addresses are stored in lower case, so a plain LIKE finds any case.
					like(invitation.email, containsPattern(normaliseEmail(search))),
					ilike(user.email, containsPattern(search)),
					ilike(user.name, containsPattern(search))
				)
	);

	const [counted] = await db
		.select({ total: count() })
		.from(invitation)
		.leftJoin(user, eq(user.id, invitation.invitedBy))
		.where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);

	const direction =
		filter.direction ??
		(filter.sort === undefined || filter.sort === 'createdAt' || filter.sort === 'expiresAt'
			? 'desc'
			: 'asc');
	const order = direction === 'asc' ? asc : desc;
	// The state as a number, in the order of the life of an invitation.
	const state = sql`case
		when ${invitation.acceptedAt} is not null then 2
		when ${invitation.revokedAt} is not null then 3
		when ${invitation.expiresAt} <= ${now} then 1
		else 0 end`;
	const orderBy: SQL[] = (() => {
		switch (filter.sort) {
			case 'email':
				return [order(invitation.email)];
			case 'role':
				return [order(invitation.role)];
			case 'status':
				return [order(state)];
			case 'invitedBy':
				return [order(sql`lower(coalesce(nullif(${user.name}, ''), ${user.email}, ''))`)];
			case 'expiresAt':
				return [order(invitation.expiresAt)];
			default:
				return [];
		}
	})();

	const rows = await db
		.select({ ...publicColumns, inviter: { id: user.id, name: user.name, email: user.email } })
		.from(invitation)
		.leftJoin(user, eq(user.id, invitation.invitedBy))
		.where(where)
		.orderBy(
			...orderBy,
			filter.sort === undefined || filter.sort === 'createdAt'
				? order(invitation.id)
				: desc(invitation.id)
		)
		.limit(pageSize)
		.offset(offset);

	return {
		items: rows.map((row) => ({ ...withStatus(row, now), inviter: row.inviter })),
		total,
		page,
		pageSize
	};
}

/** How many invitations can still be accepted at `now`. */
export async function countPendingInvitations(db: Executor, now: Date): Promise<number> {
	const [row] = await db
		.select({ total: count() })
		.from(invitation)
		.where(statusCondition('pending', now));
	return row?.total ?? 0;
}

/** Locks the row for the rest of the transaction. */
async function lockInvitation(db: Executor, id: string) {
	const [row] = await db.select().from(invitation).where(eq(invitation.id, id)).for('update');
	if (!row) throw new InvitationError('not_found');
	return row;
}

/**
 * Ends an invitation that was not accepted. Revoking one that is revoked
 * already changes nothing and writes nothing. An accepted one cannot be
 * revoked (`accepted`).
 */
export async function revokeInvitation(
	db: Executor,
	id: string,
	actor: Actor,
	now: Date
): Promise<InvitationRecord> {
	return db.transaction(async (tx) => {
		const row = await lockInvitation(tx, id);
		if (row.acceptedAt !== null) throw new InvitationError('accepted');
		if (row.revokedAt !== null) return withStatus(row, now);

		const [revoked] = await tx
			.update(invitation)
			.set({ revokedAt: now })
			.where(eq(invitation.id, id))
			.returning(publicColumns);
		if (!revoked) throw new Error('The invitation was not revoked');
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'invitation.revoke',
			entityType: 'invitation',
			entityId: id,
			detail: { reason: 'revoked' },
			ipHash: actor.ipHash
		});
		return withStatus(revoked, now);
	});
}

/**
 * Sends an invitation again: a new token and a new seven days, and the old
 * token stops working. This also revives an expired invitation. A revoked or
 * accepted one cannot be sent again; a new invitation takes its place.
 */
export async function resendInvitation(
	db: Executor,
	id: string,
	actor: Actor,
	now: Date
): Promise<{ invitation: InvitationRecord; token: string }> {
	return db.transaction(async (tx) => {
		const row = await lockInvitation(tx, id);
		if (row.acceptedAt !== null) throw new InvitationError('accepted');
		if (row.revokedAt !== null) throw new InvitationError('revoked');

		const { token, tokenHash } = newToken();
		const [renewed] = await tx
			.update(invitation)
			.set({ tokenHash, expiresAt: invitationExpiresAt(now) })
			.where(eq(invitation.id, id))
			.returning(publicColumns);
		if (!renewed) throw new Error('The invitation was not renewed');
		await recordAudit(tx, {
			actorId: actor.id,
			action: 'invitation.resend',
			entityType: 'invitation',
			entityId: id,
			detail: { expires_at: renewed.expiresAt.toISOString() },
			ipHash: actor.ipHash
		});
		return { invitation: withStatus(renewed, now), token };
	});
}

export interface AcceptOptions {
	/**
	 * What the person is called, as they typed it. It is trimmed and normalised
	 * (see normaliseDisplayName) and stored as it is on the account.
	 */
	name: string;
	/** The language the person uses on the site. Defaults to the database default, German. */
	locale?: Locale;
	timeZone?: string;
	ipHash?: string;
}

export interface AcceptedInvitation {
	user: typeof user.$inferSelect;
	invitation: InvitationRecord;
}

/**
 * Turns an invitation into an account, in one transaction: locks the row,
 * checks that it is pending, creates the user with a verified address and the
 * invited role, marks the invitation accepted and writes the audit entry. Of
 * any number of concurrent calls with one token exactly one succeeds; the
 * others fail with `accepted`.
 *
 * The refusals are `not_found`, `accepted`, `revoked`, `expired`, and
 * `account_exists` for an address that got an account some other way after the
 * invitation was written. Nothing is changed in any of those cases.
 *
 * The name is checked before anything is read, so a name that is not valid
 * touches nothing and the invitation stays good: that is a RangeError, which
 * callers prevent by checking the name with normaliseDisplayName first. The
 * audit entry says that the account has a name and never what it is.
 *
 * This does not start a session.
 */
export async function acceptInvitation(
	db: Executor,
	token: string,
	now: Date,
	options: AcceptOptions
): Promise<AcceptedInvitation> {
	const name = normaliseDisplayName(options.name);
	if (name === undefined) throw new RangeError('The display name is not valid');
	return db.transaction(async (tx) => {
		const [row] = await tx
			.select()
			.from(invitation)
			.where(eq(invitation.tokenHash, hashInvitationToken(token)))
			.for('update');
		if (!row) throw new InvitationError('not_found');
		const status = invitationStatus(row, now);
		if (status !== 'pending') throw new InvitationError(status);

		let created: typeof user.$inferSelect | undefined;
		try {
			[created] = await tx
				.insert(user)
				.values({
					name,
					email: row.email,
					emailVerified: true,
					role: row.role,
					locale: options.locale,
					timeZone: options.timeZone
				})
				.returning();
		} catch (error) {
			if (violatedConstraint(error) === 'user_email_unique') {
				throw new InvitationError('account_exists');
			}
			throw error;
		}
		if (!created) throw new Error('The user was not stored');

		const [accepted] = await tx
			.update(invitation)
			.set({ acceptedAt: now })
			.where(eq(invitation.id, row.id))
			.returning(publicColumns);
		if (!accepted) throw new Error('The invitation was not marked as accepted');
		await recordAudit(tx, {
			actorId: created.id,
			action: 'invitation.accept',
			entityType: 'invitation',
			entityId: row.id,
			detail: { role: row.role, user_id: created.id, named: true },
			ipHash: options.ipHash
		});
		return { user: created, invitation: withStatus(accepted, now) };
	});
}
