import { getDb } from '#lib/server/connections.ts';
import { loadStatistics } from '#lib/server/sharing/statistics.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadStatistics(getDb(), event, event.params.id);
