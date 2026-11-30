import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { assignableRoles, canDoInCourse, locales } from '@teach/core';
import {
	changeMemberRole,
	createCourseInvitation,
	findCourseInvitationByToken,
	acceptCourseInvitation,
	listCourseInvitations,
	listCourseMembers,
	removeMember,
	revokeCourseInvitation,
	SharingError,
	findMembership,
	type Actor,
	type Db,
	type SharingErrorCode
} from '@teach/db';
import type { Mailer } from '@teach/mail';
import { z } from 'zod';
import { requireUser } from '../auth/guard.ts';
import { requireCourseAction } from '../courses/access.ts';

export type SharingEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress'
>;

export interface SharingDeps {
	db: Db;
	mailer: Mailer;
	/** The address of the site, without a trailing slash: the links of the mails start with it. */
	origin: string;
	actorOf: (event: Pick<RequestEvent, 'locals' | 'getClientAddress'>) => Actor;
	now?: () => Date;
}

const nowOf = (deps: SharingDeps) => (deps.now ?? (() => new Date()))();

/** Why a form did nothing. The page says it in words; the code is all that travels. */
export type MembersProblem = SharingErrorCode | 'invalid_form' | 'mail_failed' | 'failed';
export type MembersForm = 'invite' | 'revoke' | 'role' | 'remove' | 'leave';

const statuses: Record<MembersProblem, number> = {
	invalid_form: 400,
	invalid_email: 400,
	already_member: 409,
	not_found: 404,
	accepted: 409,
	revoked: 409,
	expired: 409,
	wrong_account: 403,
	is_owner: 409,
	not_member: 404,
	mail_failed: 502,
	failed: 500
};

function refuse(
	form: MembersForm,
	problem: MembersProblem,
	values?: { email: string; role: string }
) {
	return fail(statuses[problem], { form, problem, values });
}

async function attempt<T>(form: MembersForm, run: () => Promise<T>) {
	try {
		return { ok: true as const, value: await run() };
	} catch (error) {
		if (error instanceof SharingError)
			return { ok: false as const, result: refuse(form, error.code) };
		throw error;
	}
}

const idSchema = z.uuid();
const roleSchema = z.enum(assignableRoles);
const localeSchema = z.enum(locales);

function text(data: FormData, name: string, max = 320): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/**
 * The people page of a course. The owner sees members with their address and role and the
 * invitations; everyone else sees only their own role and the way to leave: who else is in a
 * course is not told to a learner or an editor.
 */
export async function loadMembers(deps: SharingDeps, event: SharingEvent, courseId: string) {
	const { user, membership, role } = await requireCourseAction(deps.db, event, courseId, 'view');
	const course = { id: membership.course.id, title: membership.course.title };
	const canManage = canDoInCourse(role, 'manage_members');
	const base = { course, role, canLeave: canDoInCourse(role, 'leave'), canManage };
	if (!canManage) return { ...base, members: [], invitations: [], defaultLocale: user.locale };
	const now = nowOf(deps);
	const [members, invitations] = await Promise.all([
		listCourseMembers(deps.db, courseId),
		listCourseInvitations(deps.db, courseId, now)
	]);
	return {
		...base,
		defaultLocale: user.locale,
		members: members.map((member) => ({
			userId: member.userId,
			name: member.name,
			email: member.email,
			role: member.role,
			you: member.userId === user.id
		})),
		invitations: invitations
			.filter((entry) => entry.status === 'pending' || entry.status === 'expired')
			.map((entry) => ({
				id: entry.id,
				email: entry.email,
				role: entry.role,
				status: entry.status,
				expiresAt: entry.expiresAt.toISOString()
			}))
	};
}

/** Invites an address as editor or learner and mails the link. */
export async function inviteMember(deps: SharingDeps, event: SharingEvent, courseId: string) {
	const { user, membership } = await requireCourseAction(
		deps.db,
		event,
		courseId,
		'manage_members'
	);
	const data = await event.request.formData();
	const email = text(data, 'email');
	const role = roleSchema.safeParse(data.get('role'));
	const locale = localeSchema.safeParse(data.get('locale'));
	const values = { email, role: text(data, 'role') };
	if (email === '' || !role.success || !locale.success)
		return refuse('invite', 'invalid_form', values);

	const now = nowOf(deps);
	const created = await attempt('invite', () =>
		createCourseInvitation(deps.db, { courseId, email, role: role.data }, deps.actorOf(event), now)
	);
	if (!created.ok) return fail(created.result.status, { ...created.result.data, values });

	const { invitation, token } = created.value;
	try {
		await deps.mailer.send({
			to: invitation.email,
			kind: 'course-invitation',
			locale: locale.data,
			data: {
				inviterName: user.name.trim() === '' ? null : user.name,
				courseTitle: membership.course.title,
				role: invitation.role,
				link: `${deps.origin}/courses/join/${token}`,
				expiresAt: invitation.expiresAt,
				timeZone: user.timeZone
			}
		});
	} catch (error) {
		// The reason is the kind of error alone: a message could hold the address.
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'course_invitation_mail_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
		await revokeCourseInvitation(deps.db, courseId, invitation.id, deps.actorOf(event), now);
		return refuse('invite', 'mail_failed', values);
	}
	return { form: 'invite' as const, done: true as const, email: invitation.email };
}

export async function revokeInvitation(deps: SharingDeps, event: SharingEvent, courseId: string) {
	await requireCourseAction(deps.db, event, courseId, 'manage_members');
	const id = idSchema.safeParse((await event.request.formData()).get('id'));
	if (!id.success) return refuse('revoke', 'invalid_form');
	const done = await attempt('revoke', () =>
		revokeCourseInvitation(deps.db, courseId, id.data, deps.actorOf(event), nowOf(deps))
	);
	return done.ok ? { form: 'revoke' as const, done: true as const } : done.result;
}

export async function changeRole(deps: SharingDeps, event: SharingEvent, courseId: string) {
	await requireCourseAction(deps.db, event, courseId, 'manage_members');
	const data = await event.request.formData();
	const member = idSchema.safeParse(data.get('userId'));
	const role = roleSchema.safeParse(data.get('role'));
	if (!member.success || !role.success) return refuse('role', 'invalid_form');
	const done = await attempt('role', () =>
		changeMemberRole(deps.db, courseId, member.data, role.data, deps.actorOf(event))
	);
	return done.ok ? { form: 'role' as const, done: true as const } : done.result;
}

export async function removeFromCourse(deps: SharingDeps, event: SharingEvent, courseId: string) {
	await requireCourseAction(deps.db, event, courseId, 'manage_members');
	const member = idSchema.safeParse((await event.request.formData()).get('userId'));
	if (!member.success) return refuse('remove', 'invalid_form');
	const done = await attempt('remove', () =>
		removeMember(deps.db, courseId, member.data, deps.actorOf(event))
	);
	return done.ok ? { form: 'remove' as const, done: true as const } : done.result;
}

/** A member who is not the owner leaves the course. Their own data stays theirs. */
export async function leaveCourse(deps: SharingDeps, event: SharingEvent, courseId: string) {
	const { user } = await requireCourseAction(deps.db, event, courseId, 'leave');
	const done = await attempt('leave', () =>
		removeMember(deps.db, courseId, user.id, deps.actorOf(event), 'course.member_leave')
	);
	if (!done.ok) return done.result;
	redirect(303, '/courses');
}

// ---------------------------------------------------------------- the link

export type JoinState =
	| { state: 'ready'; courseTitle: string; inviterName: string | null; role: 'editor' | 'learner' }
	| { state: 'unknown' | 'accepted' | 'revoked' | 'expired' | 'wrong_account' };

/**
 * What the page behind the link of an invitation shows to the signed-in person. Nothing of the
 * invited address is shown: a person with another account is told it is not theirs, and an unknown
 * token is the same page as one that was never made.
 */
export async function loadJoin(
	deps: SharingDeps,
	event: SharingEvent,
	token: string
): Promise<JoinState> {
	const user = requireUser(event);
	const found = await findCourseInvitationByToken(deps.db, token, nowOf(deps));
	if (!found) return { state: 'unknown' };
	if (found.email !== user.email.toLowerCase()) {
		return { state: found.status === 'pending' ? 'wrong_account' : 'unknown' };
	}
	const mine = await findMembership(deps.db, found.courseId, user.id);
	if (mine) redirect(303, `/courses/${found.courseId}`);
	if (found.status !== 'pending') return { state: found.status };
	return {
		state: 'ready',
		courseTitle: found.courseTitle,
		inviterName: found.inviterName,
		role: found.role
	};
}

export async function acceptJoin(deps: SharingDeps, event: SharingEvent, token: string) {
	const user = requireUser(event);
	let courseId: string;
	try {
		({ courseId } = await acceptCourseInvitation(
			deps.db,
			token,
			{ id: user.id, email: user.email },
			nowOf(deps),
			deps.actorOf(event).ipHash
		));
	} catch (error) {
		if (error instanceof SharingError) {
			return fail(error.code === 'not_found' ? 404 : 409, { problem: error.code });
		}
		throw error;
	}
	redirect(303, `/courses/${courseId}`);
}
