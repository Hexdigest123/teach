import { loadProfileScreen } from '#lib/server/game/profile.ts';
import { gameDeps } from '#lib/server/game/services.ts';
import { saveGameModeAction } from '#lib/server/game/setting.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadProfileScreen(gameDeps(), event);

export const actions = {
	// The one-tap switch of the game elements.
	mode: (event) => saveGameModeAction(gameDeps(), event)
} satisfies Actions;
