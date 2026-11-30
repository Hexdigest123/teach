import { gameDeps } from '#lib/server/game/services.ts';
import { loadToday } from '#lib/server/game/today.ts';
import type { PageServerLoad } from './$types';

// The courses of the signed-in person with what waits in each, and the game layer around them.
export const load: PageServerLoad = (event) => loadToday(gameDeps(), event);
