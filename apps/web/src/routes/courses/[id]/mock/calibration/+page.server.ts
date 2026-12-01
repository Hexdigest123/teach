import { requireUser } from '#lib/server/auth/guard.ts';
import { getMockDeps } from '#lib/server/mock/deps.ts';
import { loadCalibration } from '#lib/server/mock/service.ts';
import { loadValidity } from '#lib/server/quality/service.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const deps = getMockDeps();
	const calibration = await loadCalibration(deps, user, event.params.id);
	return { ...calibration, validity: await loadValidity(deps.db, user, event.params.id) };
};
