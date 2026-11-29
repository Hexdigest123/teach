/**
 * A source of randomness that is passed in, never reached for. The same seed
 * always yields the same sequence, so anything built on it can be replayed.
 */
export interface Random {
	/** A number that is at least 0 and less than 1. */
	next(): number;
}

/**
 * Mulberry32. Small, fast and good enough for ordering tasks and simulating
 * learners. Not for anything secret. The seed is truncated to 32 bits.
 */
export function seededRandom(seed: number): Random {
	let state = seed | 0;
	return {
		next() {
			state = (state + 0x6d2b79f5) | 0;
			let t = Math.imul(state ^ (state >>> 15), 1 | state);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		}
	};
}

/** An integer that is at least 0 and less than `bound`. */
export function randomInt(random: Random, bound: number): number {
	if (!Number.isSafeInteger(bound) || bound < 1) {
		throw new RangeError('bound must be a positive integer');
	}
	return Math.floor(random.next() * bound);
}

/** A shuffled copy. The input is left as it is. */
export function shuffled<T>(random: Random, items: readonly T[]): T[] {
	const result = [...items];
	for (let last = result.length - 1; last > 0; last--) {
		const pick = randomInt(random, last + 1);
		const moved = result[last] as T;
		result[last] = result[pick] as T;
		result[pick] = moved;
	}
	return result;
}
