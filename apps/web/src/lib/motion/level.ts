/**
 * How much a celebration may do, from the game elements setting and the system's wish for less
 * motion (09, "Game elements setting"):
 *
 * - `full`: bursts, count-ups, the flame, the chip that flies.
 * - `state`: only state changes. The numbers and shapes are there in their final form, nothing
 *   moves to get there. This is calm, and it is full under reduced motion.
 * - `none`: no game element and no celebration at all. This is off.
 */
export type MotionLevel = 'full' | 'state' | 'none';

export type GameMode = 'full' | 'calm' | 'off';

export function motionLevel(mode: GameMode, reducedMotion: boolean): MotionLevel {
	if (mode === 'off') return 'none';
	if (mode === 'calm' || reducedMotion) return 'state';
	return 'full';
}

/** Whether anything moves at this level. */
export const animates = (level: MotionLevel): boolean => level === 'full';

/** Whether the game layer is shown at all at this level. */
export const shows = (level: MotionLevel): boolean => level !== 'none';
