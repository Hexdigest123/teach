import type { LogAttempt } from './types';
import { compareAttempts } from './types';
import { daysBetween } from '../schedule/time';

export interface Ratio {
	/** Null when there is nothing to measure. */
	value: number | null;
	/** The number of checks it is based on. */
	n: number;
}

const conclusive = (a: LogAttempt) =>
	a.outcome === 'correct' || a.outcome === 'incorrect' || a.outcome === 'partial';
const isCheck = (a: LogAttempt) => (a.mode === 'check' || a.mode === 'mock') && conclusive(a);

const ratio = (hits: number, n: number): Ratio => ({ value: n === 0 ? null : hits / n, n });

/**
 * Delayed accuracy: of the checks taken at least one day after the previous attempt on the same
 * skill, the share that was correct. A first attempt on a skill is not delayed.
 */
export function delayedAccuracy(log: readonly LogAttempt[]): Ratio {
	const lastDay = new Map<string, string>();
	let n = 0;
	let hits = 0;
	for (const a of [...log].sort(compareAttempts)) {
		if (a.outcome === 'pending') continue;
		const previous = lastDay.get(a.skillId);
		if (isCheck(a) && previous !== undefined && daysBetween(previous, a.localDay) >= 1) {
			n += 1;
			if (a.outcome === 'correct') hits += 1;
		}
		lastDay.set(a.skillId, a.localDay);
	}
	return ratio(hits, n);
}

/** Variant accuracy: of the checks on an item the learner had not attempted before, the share correct. */
export function variantAccuracy(log: readonly LogAttempt[]): Ratio {
	const seen = new Set<string>();
	let n = 0;
	let hits = 0;
	for (const a of [...log].sort(compareAttempts)) {
		if (a.outcome === 'pending') continue;
		if (isCheck(a) && !seen.has(a.itemId)) {
			n += 1;
			if (a.outcome === 'correct') hits += 1;
		}
		seen.add(a.itemId);
	}
	return ratio(hits, n);
}

/** What each stated confidence step means as a probability of being right. */
export const confidenceProbability: Readonly<Record<number, number>> = {
	1: 0.25,
	2: 0.5,
	3: 0.75,
	4: 0.95
};

/**
 * Calibration gap: mean stated confidence minus actual accuracy over checks with a stated
 * confidence. Positive means overconfident.
 */
export function calibrationGap(log: readonly LogAttempt[]): Ratio {
	let n = 0;
	let hits = 0;
	let stated = 0;
	for (const a of log) {
		if (!isCheck(a) || a.confidence === null) continue;
		const probability = confidenceProbability[a.confidence];
		if (probability === undefined) continue;
		n += 1;
		stated += probability;
		if (a.outcome === 'correct') hits += 1;
	}
	return { value: n === 0 ? null : stated / n - hits / n, n };
}
