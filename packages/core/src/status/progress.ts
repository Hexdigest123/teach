import type { PolicyParams } from '../policy';
import { dayDistance } from '../schedule/time';
import { countsAsCheck } from './fold';
import type { LogAttempt } from './types';
import { compareAttempts } from './types';

export interface Ratio {
	/** Null when there is nothing to measure. */
	value: number | null;
	/** The number of checks it is based on. */
	n: number;
}

/**
 * Which checks count: those whose outcome counts toward mastery under the course's policy, a
 * deterministic verdict or, on a skill without deterministically checkable items, `ai+self`.
 */
export interface CountedChecks {
	policy: Pick<PolicyParams, 'resolution'>;
	/** The skills that have no deterministically checkable item. */
	selfAssessed: ReadonlySet<string>;
}

const isCheck = (a: LogAttempt, counted: CountedChecks) =>
	countsAsCheck(a, counted.policy, { selfAssessed: counted.selfAssessed.has(a.skillId) });

const ratio = (hits: number, n: number): Ratio => ({ value: n === 0 ? null : hits / n, n });

/**
 * Delayed accuracy: of the checks taken at least one day after the previous attempt on the same
 * skill, the share that was correct. A first attempt on a skill is not delayed.
 */
export function delayedAccuracy(log: readonly LogAttempt[], counted: CountedChecks): Ratio {
	const lastDay = new Map<string, string>();
	let n = 0;
	let hits = 0;
	for (const a of [...log].sort(compareAttempts)) {
		if (a.outcome === 'pending') continue;
		const previous = lastDay.get(a.skillId);
		if (isCheck(a, counted) && previous !== undefined && dayDistance(previous, a.localDay) >= 1) {
			n += 1;
			if (a.outcome === 'correct') hits += 1;
		}
		lastDay.set(a.skillId, a.localDay);
	}
	return ratio(hits, n);
}

/** Variant accuracy: of the checks on an item the learner had not attempted before, the share correct. */
export function variantAccuracy(log: readonly LogAttempt[], counted: CountedChecks): Ratio {
	const seen = new Set<string>();
	let n = 0;
	let hits = 0;
	for (const a of [...log].sort(compareAttempts)) {
		if (a.outcome === 'pending') continue;
		if (isCheck(a, counted) && !seen.has(a.itemId)) {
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
 * Calibration gap: mean stated confidence minus actual accuracy over counted checks with a stated
 * confidence. Positive means overconfident. A skipped check states nothing about confidence and
 * stays out.
 */
export function calibrationGap(log: readonly LogAttempt[], counted: CountedChecks): Ratio {
	let n = 0;
	let hits = 0;
	let stated = 0;
	for (const a of log) {
		if (!isCheck(a, counted) || a.skipped || a.confidence === null) continue;
		const probability = confidenceProbability[a.confidence];
		if (probability === undefined) continue;
		n += 1;
		stated += probability;
		if (a.outcome === 'correct') hits += 1;
	}
	return { value: n === 0 ? null : stated / n - hits / n, n };
}
