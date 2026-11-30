import { getAuthServices, signOutFromEvent } from '#lib/server/auth/index.ts';
import {
	endOtherSessionsAction,
	endSessionAction,
	loadSessions,
	type SessionDeps
} from '#lib/server/settings/sessions.ts';
import type { Actions, PageServerLoad } from './$types';

const deps = (): SessionDeps => ({
	auth: getAuthServices().auth,
	signOut: (event) => signOutFromEvent(event)
});

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadSessions(deps(), event);

export const actions = {
	end: (event) => endSessionAction(deps(), event),
	others: (event) => endOtherSessionsAction(deps(), event)
} satisfies Actions;
