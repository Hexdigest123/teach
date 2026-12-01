/**
 * Shared pieces of the validity reports: a count of answers, and the rule that a rate is shown
 * only from a minimum number of answers on. The reports are for the people who build a course and
 * hold aggregates only: no row names a person or one of their answers.
 */

/** Answers of one group and how many of them were right (or, where a report says so, wrong). */
export interface Tally {
	answers: number;
	hits: number;
}

/** Answers a rate needs before it is shown or compared. */
export const MIN_REPORT_ANSWERS = 5;

export const emptyTally = (): Tally => ({ answers: 0, hits: 0 });

/** The share of hits, or null below `minAnswers` (and always null without answers). */
export const shareOf = (tally: Tally, minAnswers: number): number | null =>
	tally.answers > 0 && tally.answers >= minAnswers ? tally.hits / tally.answers : null;

/** A difference of two shares in percentage points, one decimal. */
export const pointsBetween = (a: number, b: number): number => Math.round((a - b) * 1000) / 10;

export const addTo = (tally: Tally, hit: boolean): void => {
	tally.answers += 1;
	if (hit) tally.hits += 1;
};
