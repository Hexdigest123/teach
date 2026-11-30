import { loadItemForm, reviewItemAction, saveItemAction } from '#lib/server/author/items.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadItemForm(authorDeps(), event, event.params.id, event.params.itemId);

export const actions = {
	save: (event) => saveItemAction(authorDeps(), event, event.params.id, event.params.itemId),
	activate: (event) =>
		reviewItemAction(authorDeps(), event, event.params.id, event.params.itemId, 'activate'),
	retire: (event) =>
		reviewItemAction(authorDeps(), event, event.params.id, event.params.itemId, 'retire')
} satisfies Actions;
