import { fail, type RequestEvent } from '@sveltejs/kit';
import { locales, userRoles, type InvitationStatus, type Locale } from '@teach/core';
import {
	createInvitation,
	InvitationError,
	listInvitationPage,
	resendInvitation,
	revokeInvitation,
	type Actor,
	type Db,
	type InvitationErrorCode,
	type InvitationRecord
} from '@teach/db';
import type { Mailer } from '@teach/mail';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';

/** What the admin's invitation page reads of a request. */
export type AdminEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress'
>;

export interface InvitationDeps {
	db: Db;
	mailer: Mailer;
	/** The site's URL, for the link in the mail. */
	origin: string;
	/** Who is behind the request, for the audit entries the query module writes. */
	actorOf: (event: AdminEvent) => Actor;
	now?: () => Date;
}

export const invitationStates = [
	'pending',
	'accepted',
	'expired',
	'revoked'
] as const satisfies readonly InvitationStatus[];

const pageSize = 25;
const maxAddressLength = 254;

/** What a person is called in the tables: their name, or their address while they have none. */
export function displayName(person: { name: string; email: string }): string {
	return person.name.trim() === '' ? person.email : person.name;
}

function readFilters(params: URLSearchParams) {
	const cursor = params.get('cursor');
	return {
		status: invitationStates.find((state) => state === params.get('state')),
		search: (params.get('q') ?? '').trim().slice(0, maxAddressLength),
		cursor: cursor !== null && z.uuid().safeParse(cursor).success ? cursor : undefined
	};
}

/** The table of invitations with the filters of the address bar. */
export async function loadInvitations(deps: InvitationDeps, event: AdminEvent) {
	const admin = requireAdmin(event);
	const { status, search, cursor } = readFilters(event.url.searchParams);
	const page = await listInvitationPage(
		deps.db,
		{ status, search, cursor, limit: pageSize },
		(deps.now ?? (() => new Date()))()
	);
	return {
		filters: { state: status ?? '', q: search },
		// Never a token or a hash: the query module does not select them.
		invitations: page.items.map((item) => ({
			id: item.id,
			email: item.email,
			role: item.role,
			status: item.status,
			invitedBy: item.inviter === null ? null : displayName(item.inviter),
			createdAt: item.createdAt.toISOString(),
			expiresAt: item.expiresAt.toISOString()
		})),
		hasPrevious: cursor !== undefined,
		nextCursor: page.nextCursor,
		defaultLocale: admin.locale,
		timeZone: admin.timeZone
	};
}

export type InvitationForm = 'create' | 'resend' | 'revoke';

/** Why an action did nothing. The page says it in words; the code is all that travels. */
export type Problem = InvitationErrorCode | 'invalid_form' | 'mail_failed';

/** What a page learns of an action that worked. Nothing in it is secret. */
export interface Done {
	form: InvitationForm;
	done: true;
	email: string;
}

const statuses: Record<Problem, number> = {
	invalid_form: 400,
	invalid_email: 400,
	not_found: 404,
	account_exists: 409,
	accepted: 409,
	revoked: 409,
	expired: 409,
	mail_failed: 502
};

function refuse(
	form: InvitationForm,
	problem: Problem,
	extra: { email?: string; values?: { email: string; role: string; locale: string } } = {}
) {
	return fail(statuses[problem], {
		form,
		problem,
		email: extra.email ?? null,
		values: extra.values
	});
}

function text(data: FormData, name: string): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.trim().slice(0, maxAddressLength) : '';
}

const idSchema = z.uuid();
const roleSchema = z.enum(userRoles);
const localeSchema = z.enum(locales);

/** Sends the link. When the mail server refuses, the invitation is withdrawn so no link is left that nobody has. */
async function deliver(
	deps: InvitationDeps,
	event: AdminEvent,
	admin: SessionUser,
	invitation: InvitationRecord,
	token: string,
	locale: Locale
): Promise<boolean> {
	try {
		await deps.mailer.send({
			to: invitation.email,
			kind: 'invitation',
			locale,
			data: {
				inviterName: admin.name.trim() === '' ? null : admin.name,
				link: `${deps.origin}/invite/${token}`,
				expiresAt: invitation.expiresAt,
				timeZone: admin.timeZone
			}
		});
		return true;
	} catch (error) {
		// The reason is the kind of error alone: a message could hold the address.
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'invitation_mail_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
		await revokeInvitation(
			deps.db,
			invitation.id,
			deps.actorOf(event),
			(deps.now ?? (() => new Date()))()
		);
		return false;
	}
}

/** Invites an address and mails the link. */
export async function inviteAction(deps: InvitationDeps, event: AdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const email = text(data, 'email');
	const role = roleSchema.safeParse(data.get('role'));
	const locale = localeSchema.safeParse(data.get('locale'));
	const values = { email, role: text(data, 'role'), locale: text(data, 'locale') };
	if (email === '' || !role.success || !locale.success) {
		return refuse('create', 'invalid_form', { values });
	}

	let created;
	try {
		created = await createInvitation(
			deps.db,
			{ email, role: role.data },
			deps.actorOf(event),
			(deps.now ?? (() => new Date()))()
		);
	} catch (error) {
		if (error instanceof InvitationError) {
			return refuse('create', error.code, { email, values });
		}
		throw error;
	}

	const sent = await deliver(deps, event, admin, created.invitation, created.token, locale.data);
	if (!sent) return refuse('create', 'mail_failed', { email: created.invitation.email, values });
	return { form: 'create', done: true, email: created.invitation.email } satisfies Done;
}

/** Gives an invitation a new link and a new week, and mails it. The old link stops working. */
export async function resendAction(deps: InvitationDeps, event: AdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(data.get('id'));
	const locale = localeSchema.safeParse(data.get('locale'));
	if (!id.success || !locale.success) return refuse('resend', 'invalid_form');

	let renewed;
	try {
		renewed = await resendInvitation(
			deps.db,
			id.data,
			deps.actorOf(event),
			(deps.now ?? (() => new Date()))()
		);
	} catch (error) {
		if (error instanceof InvitationError) return refuse('resend', error.code);
		throw error;
	}

	const sent = await deliver(deps, event, admin, renewed.invitation, renewed.token, locale.data);
	if (!sent) return refuse('resend', 'mail_failed', { email: renewed.invitation.email });
	return { form: 'resend', done: true, email: renewed.invitation.email } satisfies Done;
}

/** Ends an invitation that was not accepted. Nothing is mailed. */
export async function revokeAction(deps: InvitationDeps, event: AdminEvent) {
	requireAdmin(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(data.get('id'));
	if (!id.success) return refuse('revoke', 'invalid_form');

	try {
		const revoked = await revokeInvitation(
			deps.db,
			id.data,
			deps.actorOf(event),
			(deps.now ?? (() => new Date()))()
		);
		return { form: 'revoke', done: true, email: revoked.email } satisfies Done;
	} catch (error) {
		if (error instanceof InvitationError) return refuse('revoke', error.code);
		throw error;
	}
}
