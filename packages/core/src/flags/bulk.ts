import { shuffled, type Random } from '../random';

/** Share of a batch that has to be looked at, and the bounds of the sample. */
export const SAMPLE_SHARE = 0.1;
export const SAMPLE_MIN = 3;
export const SAMPLE_MAX = 12;
/** The most templates one bulk approval takes. */
export const BULK_MAX = 200;

/** How many templates of a batch of `size` have to be looked at. Never more than the batch. */
export function sampleSize(size: number): number {
	if (size <= 0) return 0;
	return Math.min(size, Math.min(SAMPLE_MAX, Math.max(SAMPLE_MIN, Math.ceil(size * SAMPLE_SHARE))));
}

/** A random sample of the ids, as large as `sampleSize` says. */
export function drawSample(ids: readonly string[], random: Random): string[] {
	return shuffled(random, ids).slice(0, sampleSize(ids.length));
}

export interface BulkState {
	/** Everything in the batch. */
	members: readonly string[];
	/** The templates that have to be looked at. */
	sample: readonly string[];
	/** The sampled templates the person has marked as looked at. */
	reviewed: readonly string[];
	/** The sampled templates the person rejected: the batch was not clean. */
	rejected: readonly string[];
}

export type BulkProblem = 'empty' | 'sample_open' | 'sample_failed' | 'sample_invalid';

/**
 * Whether a batch may be approved. The sample has to belong to the batch and be as large as the
 * rules say, every sampled template must have been looked at, and a rejected sample template
 * means the batch is not as clean as it looked: a new batch with a new sample is needed.
 */
export function bulkProblem(state: BulkState): BulkProblem | null {
	if (state.members.length === 0) return 'empty';
	const members = new Set(state.members);
	if (
		state.sample.length !== sampleSize(state.members.length) ||
		new Set(state.sample).size !== state.sample.length ||
		state.sample.some((id) => !members.has(id))
	)
		return 'sample_invalid';
	if (state.rejected.length > 0) return 'sample_failed';
	const reviewed = new Set(state.reviewed);
	return state.sample.every((id) => reviewed.has(id)) ? null : 'sample_open';
}

/** The statuses of templates that the review queue works on: everything not approved or retired. */
export const reviewStatuses = ['draft', 'validated', 'rejected', 'suspended'] as const;
