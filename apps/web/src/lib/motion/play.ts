import { noopEffects, type Effects } from './effects';
import type { MotionLevel } from './level';

/**
 * The effects for a level. Only `full` gets the animated ones, and the library is fetched when
 * the first of them is asked for; every other level, and the server, gets the effects that end
 * at once in the final state.
 */
export async function effectsFor(level: MotionLevel): Promise<Effects> {
	if (level !== 'full' || typeof document === 'undefined') return noopEffects;
	const { gsapEffects } = await import('./gsap-effects');
	return gsapEffects;
}
