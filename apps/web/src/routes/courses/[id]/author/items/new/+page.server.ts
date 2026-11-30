import { loadItemForm, saveItemAction } from '#lib/server/author/items.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadItemForm(authorDeps(), event, event.params.id, null);

export const actions = {
	save: (event) => saveItemAction(authorDeps(), event, event.params.id, null)
} satisfies Actions;
