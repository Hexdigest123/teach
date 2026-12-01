import type { PolicyParams } from '../policy';
import type { FsrsGrade } from './card';

export interface GradeInput {
	outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive' | 'pending';
	/** 1 to 4; null when the learner did not state any. */
	confidence: number | null;
	durationMs: number | null;
	/** What the template estimates, until the learner's own median replaces it. */
	expectedSeconds: number | null;
}

export const median = (values: readonly number[]): number | null => {
	if (values.length === 0) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * The expected time of a task in seconds: the median of the learner's own earlier checks on the
 * skill once there are enough of them, the template's estimate before.
 */
export function expectedSeconds(
	policy: Pick<PolicyParams, 'schedule'>,
	ownSeconds: readonly number[],
	templateSeconds: number | null
): number | null {
	if (ownSeconds.length >= policy.schedule.own_time_min_attempts) return median(ownSeconds);
	return templateSeconds;
}

/**
 * The FSRS grade of a check, from docs/03-learning-design.md. Only facts feed it. Null means no
 * update: an inconclusive outcome says nothing, a pending one is not resolved yet.
 *
 * An incorrect, a skipped and a partial answer are Again: the answer was not right. With
 * `schedule.grading` `binary` a correct answer is Good and nothing else. With `graded` a correct
 * answer is Hard when the learner was unsure or slow, Easy when certain and fast, Good otherwise;
 * under the status rules 2 an answer without a stated confidence counts as unsure (a missing
 * confidence is never high), under rules 1 it did not.
 */
export function gradeCheck(
	input: GradeInput,
	policy: Pick<PolicyParams, 'schedule' | 'status'>
): FsrsGrade | null {
	if (input.outcome === 'inconclusive' || input.outcome === 'pending') return null;
	if (input.outcome !== 'correct') return 1;
	const { schedule } = policy;
	if (schedule.grading === 'binary') return 3;
	const seconds = input.durationMs === null ? null : input.durationMs / 1000;
	const expected = input.expectedSeconds;
	const known = seconds !== null && expected !== null && expected > 0;
	const unsure =
		input.confidence === null
			? policy.status.rules !== 1
			: input.confidence <= schedule.hard_confidence_max;
	const slow = known && seconds > schedule.hard_time_factor * expected;
	if (unsure || slow) return 2;
	const certain = input.confidence === 4;
	const fast = known && seconds < schedule.easy_time_factor * expected;
	return certain && fast ? 4 : 3;
}
