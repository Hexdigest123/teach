import { getAuthServices } from '#lib/server/auth/index.ts';
import { loadProfile, updateProfile, type ProfileDeps } from '#lib/server/settings/profile.ts';
import type { Actions, PageServerLoad } from './$types';

const deps = (): ProfileDeps => {
	const { auth, auditor } = getAuthServices();
	return { auth, audit: (request, entry) => auditor.fromEvent(request, entry) };
};

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadProfile(event);

export const actions = {
	default: (event) => updateProfile(deps(), event)
} satisfies Actions;
