import { loadTemplateForm, saveTemplateAction } from '#lib/server/author/templates.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadTemplateForm(authorDeps(), event, event.params.id, event.params.templateId);

export const actions = {
	save: (event) =>
		saveTemplateAction(authorDeps(), event, event.params.id, event.params.templateId)
} satisfies Actions;
