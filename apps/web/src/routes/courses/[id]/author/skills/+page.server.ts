import { loadSkills } from '#lib/server/author/skills.ts';
import { authorDeps } from '#lib/server/author/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadSkills(authorDeps(), event, event.params.id);
