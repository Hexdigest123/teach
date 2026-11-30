import { requireUser } from '#lib/server/auth/guard.ts';
import { getProofDeps } from '#lib/server/proofs/deps.ts';
import { loadProofIndex } from '#lib/server/proofs/service.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadProofIndex(getProofDeps(), user, event.params.id);
};
