import { loadWeights } from '#lib/server/review/mapping.ts';
import { reviewDeps } from '#lib/server/review/deps.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadWeights(reviewDeps(), event, event.params.id);
