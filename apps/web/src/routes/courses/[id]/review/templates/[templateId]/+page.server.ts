import { authorDeps } from '#lib/server/author/services.ts';
import { loadTemplate, reviewTemplateAction } from '#lib/server/author/templates.ts';
import { loadReviewDetail, reinstateAction } from '#lib/server/templates-review/review.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const deps = authorDeps();
	const detail = await loadReviewDetail(deps, event, event.params.id, event.params.templateId);
	const template = await loadTemplate(deps, event, event.params.id, event.params.templateId);
	return { ...template, ...detail };
};

export const actions = {
	approve: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'approve'),
	reject: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'reject'),
	retire: (event) =>
		reviewTemplateAction(authorDeps(), event, event.params.id, event.params.templateId, 'retire'),
	reinstate: (event) =>
		reinstateAction(authorDeps(), event, event.params.id, event.params.templateId)
} satisfies Actions;
