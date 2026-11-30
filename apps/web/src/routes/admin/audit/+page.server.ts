import { getDb } from '#lib/server/connections.ts';
import { loadAudit } from '#lib/server/admin/audit.ts';
import type { PageServerLoad } from './$types';

// The page only reads: there are no actions, so nothing can change an entry.
export const load: PageServerLoad = (event) => loadAudit({ db: getDb() }, event);
