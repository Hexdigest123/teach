import { loadSettings, saveSettingsAction } from '#lib/server/progress/settings.ts';
import { progressDeps } from '#lib/server/progress/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadSettings(progressDeps(), event, event.params.id);

export const actions = {
	save: (event) => saveSettingsAction(progressDeps(), event, event.params.id)
} satisfies Actions;
