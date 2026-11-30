import {
	loadTemplate,
	reviewTemplateAction,
	runGatesAction
} from '#lib/server/author/templates.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadTemplate(authorDeps(), event, event.params.id, event.params.templateId);

export const actions = {
	gates: (event) => runGatesAction(authorDeps(), event, event.params.id, event.params.templateId),
	approve: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'approve'),
	reject: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'reject'),
	retire: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'retire')
} satisfies Actions;
