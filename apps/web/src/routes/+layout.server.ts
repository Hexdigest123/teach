import { gameDeps } from '#lib/server/game/services.ts';
import { loadSetting } from '#lib/server/game/setting.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async (event) => ({
	theme: event.locals.theme,
	user: event.locals.user,
	// How much of the game layer this person sees, and whether sounds are on.
	game: await loadSetting(gameDeps(), event)
});
