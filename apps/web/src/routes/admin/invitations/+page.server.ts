import { ORIGIN } from '$app/env/private';
import { getDb, getMailer } from '#lib/server/connections.ts';
import { actorFromEvent } from '#lib/server/auth/index.ts';
import {
	inviteAction,
	loadInvitations,
	resendAction,
	revokeAction,
	type InvitationDeps
} from '#lib/server/admin/invitations.ts';
import type { Actions, PageServerLoad } from './$types';

const deps = (): InvitationDeps => ({
	db: getDb(),
	mailer: getMailer(),
	origin: ORIGIN,
	actorOf: actorFromEvent
});

// Each one asks for an admin itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadInvitations(deps(), event);

export const actions = {
	create: (event) => inviteAction(deps(), event),
	resend: (event) => resendAction(deps(), event),
	revoke: (event) => revokeAction(deps(), event)
} satisfies Actions;
