/**
 * Motion foundations.
 *
 * Plain state changes (a press, a hover, a panel appearing) are CSS
 * transitions that read the motion tokens of styles/tokens.css. Anything that
 * needs more than that, such as the celebration burst, count-ups and
 * sequenced timelines, is built with GSAP, and every one of those animations
 * lives in this folder and nowhere else. A lint rule forbids importing
 * 'gsap' or any of its subpaths outside src/lib/motion, so a screen or a
 * component asks this folder for an effect and never reaches for the library.
 *
 * This file holds what every animation needs: the preference of the person for
 * less motion, and the tokens as numbers. The rest sits beside it:
 *
 * - level.ts: how much may move, from the game elements setting and reduced motion
 * - effects.ts: the effects as an interface, and the ones that do nothing
 * - gsap-effects.ts: the same effects built with GSAP, loaded only at the full level
 * - play.ts: the effects for a level
 * - xp-chip.ts: flyXpChip, the chip that flies to the counter after a final verdict
 */

export const durations = ['press', 'panel', 'progress', 'count', 'burst'] as const;
export type MotionDuration = (typeof durations)[number];

const reducedQuery = '(prefers-reduced-motion: reduce)';

/**
 * True when the operating system asks for reduced motion, or when the page or
 * a part of it carries data-motion="reduced", which is where the game
 * elements setting (calm, off) will attach. False on the server.
 */
export function prefersReducedMotion(scope?: Element): boolean {
	if (typeof document === 'undefined') return false;
	const root = scope ?? document.documentElement;
	if (root.closest('[data-motion="reduced"]') !== null) return true;
	return typeof matchMedia === 'function' && matchMedia(reducedQuery).matches;
}

/** A CSS time such as "250ms" or "0.25s" as milliseconds; NaN for anything else. */
export function parseDuration(value: string): number {
	const match = /^\s*(-?\d*\.?\d+)\s*(ms|s)\s*$/.exec(value);
	if (!match) return NaN;
	const amount = Number(match[1]);
	return match[2] === 's' ? amount * 1000 : amount;
}

/**
 * The value of a motion token as written in tokens.css, for example
 * motionToken('ease-spring'). Empty on the server.
 */
export function motionToken(name: string, scope?: Element): string {
	if (typeof document === 'undefined') return '';
	const element = scope ?? document.documentElement;
	return getComputedStyle(element).getPropertyValue(`--motion-${name}`).trim();
}

/**
 * A duration in milliseconds. It is 0 under reduced motion, because the
 * tokens collapse there, so an animation that uses it stands still too.
 */
export function motionDuration(name: MotionDuration, scope?: Element): number {
	const milliseconds = parseDuration(motionToken(`duration-${name}`, scope));
	return Number.isNaN(milliseconds) ? 0 : milliseconds;
}
