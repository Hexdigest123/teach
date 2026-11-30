import { authorDeps } from '#lib/server/author/services.ts';
import { loadCoverage } from '#lib/server/templates-review/coverage.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadCoverage(authorDeps(), event, event.params.id);
