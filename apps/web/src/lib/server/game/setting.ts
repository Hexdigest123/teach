import { fail, type RequestEvent } from '@sveltejs/kit';
import { gameModes, type GameMode } from '@teach/core';
import { getGameSetting, setGameMode, setSoundEffects, type Db } from '@teach/db';
import { requireUser } from '../auth/guard.ts';

/** What the game elements setting reads of a request. */
export type GameEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress' | 'cookies'
>;

export interface GameDeps {
	db: Db;
	now?: () => Date;
}

export interface GameSetting {
	mode: GameMode;
	sound: boolean;
}

/** What a person who is not known sees: everything, silently. The layout never asks without a person. */
export const defaultSetting: GameSetting = { mode: 'full', sound: false };

export const isGameMode = (value: unknown): value is GameMode =>
	typeof value === 'string' && (gameModes as readonly string[]).includes(value);

/** The setting of the signed-in person, for the layout. */
export async function loadSetting(deps: GameDeps, event: Pick<RequestEvent, 'locals'>) {
	const user = event.locals.user;
	if (user === null) return defaultSetting;
	return getGameSetting(deps.db, user.id);
}

/** The game section of the settings: the stored mode and sound. */
export async function loadGameSettings(deps: GameDeps, event: GameEvent) {
	const user = requireUser(event);
	return { setting: await getGameSetting(deps.db, user.id) };
}

async function formOf(event: GameEvent): Promise<FormData | null> {
	try {
		return await event.request.formData();
	} catch {
		return null;
	}
}

/**
 * Saves the game elements setting and the sound switch, written by the settings section. The
 * checkbox of the sound is present when on and absent when off, as a form sends it.
 */
export async function saveGameSettingsAction(deps: GameDeps, event: GameEvent) {
	const user = requireUser(event);
	const data = await formOf(event);
	const mode = data?.get('mode');
	if (data === null || !isGameMode(mode)) return fail(400, { problem: 'invalid_mode' as const });
	try {
		await setGameMode(deps.db, user.id, mode);
		await setSoundEffects(deps.db, user.id, data.get('sound') !== null);
	} catch {
		return fail(500, { problem: 'failed' as const });
	}
	return { saved: true as const };
}

/** The one-tap switch of the profile: the mode only, the sound stays as it is. */
export async function saveGameModeAction(deps: GameDeps, event: GameEvent) {
	const user = requireUser(event);
	const data = await formOf(event);
	const mode = data?.get('mode');
	if (!isGameMode(mode)) return fail(400, { problem: 'invalid_mode' as const });
	try {
		await setGameMode(deps.db, user.id, mode);
	} catch {
		return fail(500, { problem: 'failed' as const });
	}
	return { saved: true as const };
}
