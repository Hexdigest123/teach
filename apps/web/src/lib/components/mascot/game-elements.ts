import { getContext, setContext } from 'svelte';

/**
 * The game elements setting of a person (09, "Game elements setting"). The
 * setting itself arrives with the profile in M6; until then a layout that
 * knows it calls setGameElements with a getter, and everything below it
 * follows. Without one the setting is full.
 *
 * It is context and not a module variable, so that one person's setting
 * cannot reach another request on the server.
 */
export type GameElements = 'full' | 'calm' | 'off';

const key = Symbol('game-elements');

export function setGameElements(current: () => GameElements): void {
	setContext(key, current);
}

/** A getter for the setting in force; call it where it is used so that a change is followed. */
export function useGameElements(): () => GameElements {
	return getContext<(() => GameElements) | undefined>(key) ?? (() => 'full');
}
