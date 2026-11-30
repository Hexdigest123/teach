import { acceptJoin, loadJoin } from '#lib/server/sharing/members.ts';
import { sharingDeps } from '#lib/server/sharing/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => ({
	join: await loadJoin(sharingDeps(), event, event.params.token)
});

export const actions = {
	default: (event) => acceptJoin(sharingDeps(), event, event.params.token)
} satisfies Actions;
