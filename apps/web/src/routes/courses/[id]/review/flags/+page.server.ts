import { loadFlags } from '#lib/server/flags/review.ts';
import { flagDeps } from '#lib/server/flags/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadFlags(flagDeps(), event, event.params.id);
