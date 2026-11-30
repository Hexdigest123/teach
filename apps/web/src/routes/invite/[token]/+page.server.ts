import { getLocale } from '#lib/paraglide/runtime.js';
import { acceptInvitationFromEvent, openInvitation } from '#lib/server/auth/index.ts';
import { getDb } from '#lib/server/connections.ts';
import { acceptAction, loadInvitation, type InviteDeps } from '#lib/server/invite/page.ts';
import type { Actions, PageServerLoad } from './$types';

const deps = (): InviteDeps => ({
	db: getDb(),
	open: openInvitation,
	accept: acceptInvitationFromEvent,
	locale: getLocale
});

export const load: PageServerLoad = (event) => loadInvitation(deps(), event);

export const actions = {
	default: (event) => acceptAction(deps(), event)
} satisfies Actions;
