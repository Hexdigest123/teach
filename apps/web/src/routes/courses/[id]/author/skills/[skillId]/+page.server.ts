import { loadSkillForm, saveSkillAction } from '#lib/server/author/skills.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadSkillForm(authorDeps(), event, event.params.id, event.params.skillId);

export const actions = {
	save: (event) => saveSkillAction(authorDeps(), event, event.params.id, event.params.skillId)
} satisfies Actions;
