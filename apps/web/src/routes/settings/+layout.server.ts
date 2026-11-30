import { requireUser } from '#lib/server/auth/guard.ts';
import type { LayoutServerLoad } from './$types';

// Page loads run beside this one, so each of them asks for a signed-in person as well.
export const load: LayoutServerLoad = (event) => {
	requireUser(event);
};
