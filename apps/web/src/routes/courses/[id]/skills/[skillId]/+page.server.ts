import { loadSkillPage } from '#lib/server/progress/progress.ts';
import { progressDeps } from '#lib/server/progress/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadSkillPage(progressDeps(), event, event.params.id, event.params.skillId);
