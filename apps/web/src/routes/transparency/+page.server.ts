import { getDb } from '#lib/server/connections.ts';
import { loadTransparency } from '#lib/server/sharing/transparency.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadTransparency(getDb(), event);
