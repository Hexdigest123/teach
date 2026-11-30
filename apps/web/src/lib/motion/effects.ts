/**
 * The effects of the celebration layer, as an interface. Screens and the queue ask for an effect
 * and wait for it; what runs behind it is either GSAP (gsap-effects.ts) or nothing. Tests, the
 * calm setting and reduced motion use the second, which finishes at once and leaves every
 * element in its final state, so that all of it is deterministic.
 */
export interface Effect {
	/** Resolves when the effect has ended, whether it ran out or was skipped. */
	readonly finished: Promise<void>;
	/** Ends the effect now, with everything in its final state. */
	skip(): void;
}

export interface CountUpOptions {
	from: number;
	to: number;
	/** Milliseconds. */
	duration: number;
	/** Called with whole numbers, the last time with `to`. */
	onUpdate: (value: number) => void;
}

export interface ChipFlightOptions {
	/** Milliseconds. */
	duration: number;
	/** Where the chip starts, as a rectangle on the page; the centre of the chip is placed there. */
	from: DOMRect;
	/** The counter it flies to. */
	target: Element;
	/** A smaller flight, for a wrong answer. */
	small?: boolean;
}

export interface BurstOptions {
	/** Milliseconds, at most 1200. */
	duration: number;
	/** The number of particles. */
	count: number;
	/** CSS colours of the particles, repeated in turn. */
	colours: readonly string[];
}

export interface RingOptions {
	/** Milliseconds. */
	duration: number;
	/** The ring's stroke dash offset at the start and at the end. */
	from: number;
	to: number;
}

export interface FlameOptions {
	/** The flame flickers at most this many times and then rests; never more than three. */
	flickers: number;
}

export interface Effects {
	countUp(options: CountUpOptions): Effect;
	/** Flies `chip` (an element that is already on the page) to the counter and removes it. */
	flyChip(chip: HTMLElement, options: ChipFlightOptions): Effect;
	/** Scatters particles from the centre of `container` and removes them. */
	burst(container: HTMLElement, options: BurstOptions): Effect;
	/** Draws the stroke of a ring circle from one dash offset to another. */
	ring(circle: SVGElement, options: RingOptions): Effect;
	/** The short flicker of the streak flame. */
	flame(element: Element, options: FlameOptions): Effect;
}

const ended: Effect = { finished: Promise.resolve(), skip() {} };

/**
 * Effects that do nothing and leave the final state: the count is at its end value, the chip is
 * gone, the ring is full. Calm, reduced motion, the server and the tests use it.
 */
export const noopEffects: Effects = {
	countUp({ to, onUpdate }) {
		onUpdate(to);
		return ended;
	},
	flyChip(chip) {
		chip.remove();
		return ended;
	},
	burst() {
		return ended;
	},
	ring(circle, { to }) {
		circle.setAttribute('stroke-dashoffset', String(to));
		return ended;
	},
	flame() {
		return ended;
	}
};

/** An effect that ends when `run` calls the callback it is given, or when it is skipped. */
export function effectOf(run: (done: () => void) => (() => void) | void): Effect {
	let finish!: () => void;
	let over = false;
	const finished = new Promise<void>((resolve) => {
		finish = () => {
			if (over) return;
			over = true;
			resolve();
		};
	});
	const stop = run(finish);
	return {
		finished,
		skip() {
			if (over) return;
			stop?.();
			finish();
		}
	};
}
