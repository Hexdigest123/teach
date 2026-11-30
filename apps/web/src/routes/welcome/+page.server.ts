import { getAuth } from '#lib/server/auth/index.ts';
import { loadWelcome, type WelcomeDeps } from '#lib/server/invite/welcome.ts';
import type { PageServerLoad } from './$types';

const deps = (): WelcomeDeps => ({
	listPasskeys: (headers) => getAuth().api.listPasskeys({ headers })
});

export const load: PageServerLoad = (event) => loadWelcome(deps(), event);
