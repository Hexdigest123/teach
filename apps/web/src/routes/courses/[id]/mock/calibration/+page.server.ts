import { requireUser } from '#lib/server/auth/guard.ts';
import { getMockDeps } from '#lib/server/mock/deps.ts';
import { loadCalibration } from '#lib/server/mock/service.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadCalibration(getMockDeps(), user, event.params.id);
};
