import { motionLevel, type GameMode, type MotionLevel } from '#lib/motion/level.ts';

/**
 * The celebration queue (09, "Celebrations"). What a person earns during a session is collected
 * here and shown only after the last task, so that nothing interrupts the tasks; the summary
 * releases it and plays it back one event at a time. The queue is plain data and holds no timers,
 * so it is the same in a test as on the screen.
 */
export const celebrationKinds = [
	'session',
	'lesson',
	'streak',
	'consolidating',
	'mastered',
	'quest',
	'badge'
] as const;
export type CelebrationKind = (typeof celebrationKinds)[number];

export type CelebrationSize = 'small' | 'medium' | 'large';

export interface CelebrationEvent {
	kind: CelebrationKind;
	/** What the event is about; the same kind and key are shown once. */
	key: string;
	/** What the screen needs to say it: a skill name, a number of days, a badge. */
	detail?: Readonly<Record<string, string | number>>;
}

export interface Queued extends CelebrationEvent {
	size: CelebrationSize;
	/** Whether the event may move. False at calm and under reduced motion: it only changes state. */
	animate: boolean;
}

/** The size of each event, fixed (09, table of celebrations). */
export const sizeOf: Record<CelebrationKind, CelebrationSize> = {
	session: 'large',
	lesson: 'large',
	mastered: 'large',
	streak: 'medium',
	consolidating: 'medium',
	quest: 'medium',
	badge: 'medium'
};

/**
 * The order of playback. The session itself first, then the lesson of the path it passed, then
 * what the skills did, then the streak milestone, then the quests, and the badges last: they are
 * a sheet after the summary.
 */
const order: Record<CelebrationKind, number> = {
	session: 0,
	lesson: 1,
	mastered: 2,
	consolidating: 3,
	streak: 4,
	quest: 5,
	badge: 6
};

export interface CelebrationQueueOptions {
	mode: GameMode;
	reducedMotion?: boolean;
	/** Called after every change, with the queue. */
	onchange?: (queue: CelebrationQueue) => void;
}

export class CelebrationQueue {
	#level: MotionLevel;
	#items: Queued[] = [];
	#seen = new Set<string>();
	#held = true;
	readonly #onchange: ((queue: CelebrationQueue) => void) | undefined;

	constructor(options: CelebrationQueueOptions) {
		this.#level = motionLevel(options.mode, options.reducedMotion ?? false);
		this.#onchange = options.onchange;
	}

	get level(): MotionLevel {
		return this.#level;
	}

	/** Whether the session is still open: nothing is handed out until `release`. */
	get held(): boolean {
		return this.#held;
	}

	/** How many events wait, whether or not they can be handed out yet. */
	get size(): number {
		return this.#items.length;
	}

	/** Every waiting event in playback order, without taking any. */
	get waiting(): readonly Queued[] {
		return this.#items;
	}

	/**
	 * Adds an event. With the game elements at off nothing is celebrated, so nothing is added; an
	 * event that was added before, by kind and key, is not added again.
	 */
	push(event: CelebrationEvent): boolean {
		if (this.#level === 'none') return false;
		const id = `${event.kind}:${event.key}`;
		if (this.#seen.has(id)) return false;
		this.#seen.add(id);
		this.#items.push({ ...event, size: sizeOf[event.kind], animate: this.#level === 'full' });
		this.#items.sort((a, b) => order[a.kind] - order[b.kind]);
		this.#changed();
		return true;
	}

	/** The session has ended: what was collected may now be shown. */
	release(): void {
		if (!this.#held) return;
		this.#held = false;
		this.#changed();
	}

	/** The event in front, or null while the session is open or when none is left. */
	peek(): Queued | null {
		return this.#held ? null : (this.#items[0] ?? null);
	}

	/** Takes the event in front: it has been shown and dismissed. */
	next(): Queued | null {
		if (this.#held) return null;
		const item = this.#items.shift() ?? null;
		if (item) this.#changed();
		return item;
	}

	/** Starts over with the setting and the reduced-motion preference as the page found them. */
	reset(options: { mode: GameMode; reducedMotion?: boolean }): void {
		this.#level = motionLevel(options.mode, options.reducedMotion ?? false);
		this.#items = [];
		this.#seen.clear();
		this.#held = true;
		this.#changed();
	}

	/** Throws away what waits and forgets what was seen: for a navigation, so that nothing shows later on another page. */
	clear(): void {
		if (this.#items.length === 0 && this.#seen.size === 0) return;
		this.#items = [];
		this.#seen.clear();
		this.#held = true;
		this.#changed();
	}

	#changed(): void {
		this.#onchange?.(this);
	}
}
