import { requireAdmin } from '#lib/server/auth/guard.ts';
import type { LayoutServerLoad } from './$types';

// Page loads run beside this one, so each of them asks for an admin as well.
export const load: LayoutServerLoad = (event) => {
	requireAdmin(event);
};
