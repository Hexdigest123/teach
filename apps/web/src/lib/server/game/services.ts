import { getDb } from '../connections.ts';
import type { GameDeps } from './setting.ts';

/** What the routes of the game layer use, made on first use: the build has no database to open. */
export function gameDeps(): GameDeps {
	return { db: getDb() };
}
