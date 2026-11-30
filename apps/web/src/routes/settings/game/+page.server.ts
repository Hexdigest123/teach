import { gameDeps } from '#lib/server/game/services.ts';
import { loadGameSettings, saveGameSettingsAction } from '#lib/server/game/setting.ts';
import type { Actions, PageServerLoad } from './$types';

// Each one asks for a signed-in person itself: an action does not run the loads.
export const load: PageServerLoad = (event) => loadGameSettings(gameDeps(), event);

export const actions = {
	default: (event) => saveGameSettingsAction(gameDeps(), event)
} satisfies Actions;
