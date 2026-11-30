import { getContext, setContext } from 'svelte';
import {
	setGameElements,
	useGameElements,
	type GameElements
} from '#lib/components/mascot/game-elements.ts';
import { playSound, type SoundName } from './game-sound.ts';

export type { GameElements } from '#lib/components/mascot/game-elements.ts';
export { useGameElements };

/** How much of the game layer a person sees, and whether sounds are on. */
export interface GameSetting {
	mode: GameElements;
	sound: boolean;
}

const soundKey = Symbol('game-sound');

/**
 * Called once at layout level with a getter over the data of the layout. The mascot and every
 * game component below follow it, and so does the sound switch. It is context and not a module
 * variable, so that one person's setting cannot reach another request on the server.
 */
export function provideGameSetting(current: () => GameSetting): void {
	setGameElements(() => current().mode);
	setContext(soundKey, () => current().sound);
}

/** Whether the game layer is shown at all: false with the setting at off. */
export function useGameShown(): () => boolean {
	const mode = useGameElements();
	return () => mode() !== 'off';
}

export interface Sound {
	enabled: () => boolean;
	/** Plays one of the three sounds when the person has switched them on. Call it from a user action. */
	play: (name: SoundName) => void;
}

export function useSound(): Sound {
	const read = getContext<(() => boolean) | undefined>(soundKey) ?? (() => false);
	const mode = useGameElements();
	// With the game elements at off there is nothing to celebrate, so there is no sound either.
	const enabled = () => read() && mode() !== 'off';
	return {
		enabled,
		play: (name) => {
			if (enabled()) playSound(name);
		}
	};
}
