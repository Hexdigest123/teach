import { loadTemplates } from '#lib/server/author/templates.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadTemplates(authorDeps(), event, event.params.id);
