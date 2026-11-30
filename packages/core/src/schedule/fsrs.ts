/**
 * FSRS-6 in plain TypeScript: the memory model of the Free Spaced Repetition Scheduler with its
 * default weights, equal to what `ts-fsrs` 6.0.1 computed for the settings this project uses (no fuzz,
 * no learning steps, whole-day intervals). Every number was checked against that library over
 * random review sequences before the library was removed; `fsrs.golden.ts` keeps its output as
 * fixtures. The formulas are those of
 * https://github.com/open-spaced-repetition/awesome-fsrs/wiki/The-Algorithm#fsrs-6
 *
 * Grades: 1 Again, 2 Hard, 3 Good, 4 Easy. Stability is in days, difficulty between 1 and 10.
 */

/** The 21 default weights of FSRS-6. */
export const FSRS_WEIGHTS: readonly number[] = [
	0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835,
	0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542
];

const S_MIN = 0.001;
const S_MAX = 36500;
const D_MIN = 1;
const D_MAX = 10;

const w = FSRS_WEIGHTS as readonly [
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number,
	number
];

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
/** The library rounds every intermediate to eight decimals; so does this code, to give equal numbers. */
const round8 = (value: number) => Math.round(value * 1e8) / 1e8;

const DECAY = -w[20];
const FACTOR = round8(Math.exp(Math.log(0.9) / DECAY) - 1);

export interface MemoryState {
	stability: number;
	difficulty: number;
}

/** Probability of recall after `elapsedDays` for a memory of the given stability. */
export const retrievability = (elapsedDays: number, stability: number): number =>
	round8(Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY));

const initialStability = (grade: number): number => clamp(w[grade - 1]!, S_MIN, S_MAX);
const rawInitialDifficulty = (grade: number): number =>
	round8(w[4] - Math.exp((grade - 1) * w[5]) + 1);

function nextDifficulty(difficulty: number, grade: number): number {
	const delta = -w[6] * (grade - 3);
	const damped = round8((delta * (10 - difficulty)) / 9);
	const next = difficulty + damped;
	const reverted = round8(w[7] * rawInitialDifficulty(4) + (1 - w[7]) * next);
	return clamp(reverted, D_MIN, D_MAX);
}

function nextRecallStability(d: number, s: number, r: number, grade: number): number {
	const hard = grade === 2 ? w[15] : 1;
	const easy = grade === 4 ? w[16] : 1;
	return round8(
		clamp(
			s *
				(1 +
					Math.exp(w[8]) *
						(11 - d) *
						Math.pow(s, -w[9]) *
						(Math.exp((1 - r) * w[10]) - 1) *
						hard *
						easy),
			S_MIN,
			S_MAX
		)
	);
}

function nextForgetStability(d: number, s: number, r: number): number {
	return round8(
		clamp(
			w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]),
			S_MIN,
			S_MAX
		)
	);
}

/**
 * The memory state after a review. `previous` is null for the first review. Without learning
 * steps the stability after a failure is at most the one before.
 */
export function nextMemory(
	previous: MemoryState | null,
	elapsedDays: number,
	grade: number
): MemoryState {
	if (previous === null) {
		return {
			difficulty: clamp(rawInitialDifficulty(grade), D_MIN, D_MAX),
			stability: initialStability(grade)
		};
	}
	const { stability: s, difficulty: d } = previous;
	const r = retrievability(elapsedDays, s);
	let stability: number;
	if (grade === 1) {
		stability = clamp(round8(s), S_MIN, nextForgetStability(d, s, r));
	} else {
		stability = nextRecallStability(d, s, r, grade);
	}
	return { difficulty: nextDifficulty(d, grade), stability };
}

/** Whole days until the recall probability falls to `retention`; at least one. */
export function intervalFor(stability: number, retention: number): number {
	if (!Number.isFinite(retention) || retention <= 0 || retention > 1) {
		throw new RangeError('retention must be in (0, 1]');
	}
	return Math.max(Math.round((stability / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1)), 1);
}

/**
 * The interval after a review with `grade`. The four possible intervals are kept in order: each
 * grade waits at least one day longer than the one below it, all cut at `maxIntervalDays`.
 */
export function scheduleDays(
	previous: MemoryState | null,
	elapsedDays: number,
	grade: number,
	retention: number,
	maxIntervalDays: number
): number {
	let days = 0;
	for (let g = 1; g <= grade; g++) {
		const candidate = intervalFor(nextMemory(previous, elapsedDays, g).stability, retention);
		days =
			g === 1
				? Math.min(candidate, maxIntervalDays)
				: Math.min(Math.max(candidate, days + 1), maxIntervalDays);
	}
	return days;
}
