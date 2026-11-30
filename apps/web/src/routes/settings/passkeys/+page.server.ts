import { actorFromEvent, getAuthServices } from '#lib/server/auth/index.ts';
import { getDb } from '#lib/server/connections.ts';
import {
	loadPasskeys,
	removePasskeyAction,
	renamePasskeyAction,
	type PasskeyDeps
} from '#lib/server/settings/passkeys.ts';
import type { Actions, PageServerLoad } from './$types';

const deps = (): PasskeyDeps => ({
	db: getDb(),
	stepUp: getAuthServices().stepUp,
	actorOf: (event) => actorFromEvent(event)
});

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadPasskeys(deps(), event);

export const actions = {
	rename: (event) => renamePasskeyAction(deps(), event),
	remove: (event) => removePasskeyAction(deps(), event)
} satisfies Actions;
