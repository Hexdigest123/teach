import { noopEffects, type Effects } from './effects';
import { motionLevel, type GameMode } from './level';
import { effectsFor } from './play';
import { motionDuration, prefersReducedMotion } from './index';

export interface XpChipOptions {
	/** The XP of the final verdict. */
	amount: number;
	/** The game elements setting of the person. */
	mode: GameMode;
	/** Where the chip starts: the element or the rectangle of the verdict action. Default: the lower middle of the screen. */
	from?: Element | DOMRect;
	/** The counter in the header. Default: the element marked `data-xp-counter`. */
	target?: Element | null;
	/** A wrong or undecided verdict earns its base XP with a smaller flight. */
	small?: boolean;
	/** Replaces the effects, which is how a test keeps it deterministic. */
	effects?: Effects;
	/** Overrides the reading of the reduced-motion preference. */
	reducedMotion?: boolean;
	/** Milliseconds of the flight. Default: the count-up token. */
	duration?: number;
	/** Where the chip is put while it flies. Default: the body. */
	parent?: HTMLElement;
}

export type XpChipResult = 'flew' | 'skipped';

const fallbackRect = (): DOMRect => {
	const width = typeof innerWidth === 'number' ? innerWidth : 360;
	const height = typeof innerHeight === 'number' ? innerHeight : 640;
	return new DOMRect(width / 2, height - 96, 0, 0);
};

/**
 * The chip with the amount that flies to the XP counter once a verdict is final (09, "Verdict
 * panel"). The study page calls it after the verdict arrives, outside the verdict panel, so that a
 * reward and a verdict are not read together:
 *
 *     flyXpChip({ amount: 15, mode: data.gameMode, small: outcome !== 'correct' });
 *
 * It moves only at the full setting without reduced motion. At calm the counter just shows its
 * new number, and at off there is no counter and nothing to fly to; both return 'skipped'
 * without touching the page. The chip is hidden from assistive technology: the counter says the
 * new total.
 */
export async function flyXpChip(options: XpChipOptions): Promise<XpChipResult> {
	if (typeof document === 'undefined') return 'skipped';
	const reduced = options.reducedMotion ?? prefersReducedMotion();
	const level = motionLevel(options.mode, reduced);
	if (level !== 'full' || options.amount <= 0) return 'skipped';
	const target =
		options.target === undefined ? document.querySelector('[data-xp-counter]') : options.target;
	if (!target) return 'skipped';
	const effects = options.effects ?? (await effectsFor(level));
	if (effects === noopEffects) return 'skipped';

	const chip = document.createElement('span');
	chip.setAttribute('aria-hidden', 'true');
	chip.dataset.xpChip = '';
	chip.textContent = `+${options.amount}`;
	Object.assign(chip.style, {
		zIndex: '60',
		pointerEvents: 'none',
		border: '2px solid var(--xp-deep)',
		borderRadius: '999px',
		background: 'var(--xp)',
		color: 'var(--xp-ink)',
		padding: '0.125rem 0.75rem',
		fontWeight: '800',
		fontVariantNumeric: 'tabular-nums'
	});
	(options.parent ?? document.body).append(chip);
	const from = options.from;
	const flight = effects.flyChip(chip, {
		duration: options.duration ?? (motionDuration('count') || 600),
		from:
			from && 'getBoundingClientRect' in from
				? from.getBoundingClientRect()
				: (from ?? fallbackRect()),
		target,
		small: options.small === true
	});
	await flight.finished;
	return 'flew';
}
