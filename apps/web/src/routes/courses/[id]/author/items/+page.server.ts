import { loadItems } from '#lib/server/author/items.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadItems(authorDeps(), event, event.params.id);
