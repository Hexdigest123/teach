import { MAX_HINT_RUNG } from '@teach/core';

/**
 * The hint ladder of practice mode (docs/03, "Practice mode and the hint ladder"). The rung used
 * is recorded on the attempt. A rung is climbed one step at a time and never taken back.
 */
export type HintRung = 1 | 2 | 3 | 4;

/** What a rung gives: a question about the concept, the method, the first step, the solution. */
export type RungKind = 'concept' | 'method' | 'first_step' | 'solution';

const kinds: Record<HintRung, RungKind> = {
	1: 'concept',
	2: 'method',
	3: 'first_step',
	4: 'solution'
};

export const rungKind = (rung: HintRung): RungKind => kinds[rung];

export const isHintRung = (value: unknown): value is HintRung =>
	typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_HINT_RUNG;

/** The rung that the next request reaches from the one used so far; null at the top. */
export function nextRung(used: number): HintRung | null {
	const next = Math.max(0, Math.floor(used)) + 1;
	return isHintRung(next) ? next : null;
}

/** The rung as a number a column can hold, whatever came from storage. */
export function clampRung(value: unknown): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
	return Math.min(Math.max(Math.floor(value), 0), MAX_HINT_RUNG);
}

/** The reference solution is shown at the top rung: the attempt is then marked as revealed. */
export const revealsSolution = (rung: number): boolean => rung >= MAX_HINT_RUNG;
