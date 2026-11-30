export const MINUTE_MS = 60_000;

/** The moment a sitting ends: the duration after its start, fixed by the server. */
export const deadlineOf = (startedAt: number, durationMinutes: number): number =>
	startedAt + durationMinutes * MINUTE_MS;

export type SittingState = 'open' | 'expired' | 'submitted';

/** Where a sitting stands at `now`. A submitted sitting stays submitted; an unsubmitted one past its end is expired. */
export function sittingState(
	sitting: { deadlineAt: number; submittedAt: number | null },
	now: number
): SittingState {
	if (sitting.submittedAt !== null) return 'submitted';
	return now >= sitting.deadlineAt ? 'expired' : 'open';
}

/** Milliseconds left, never below zero. */
export const remainingMs = (deadlineAt: number, now: number): number =>
	Math.max(0, deadlineAt - now);

export const mockExamStatuses = ['draft', 'ready', 'retired'] as const;
export type MockExamStatus = (typeof mockExamStatuses)[number];

/** Who decides a part: the checker of the task, or the learner against the reference solution. */
export const mockGradings = ['checker', 'self'] as const;
export type MockGrading = (typeof mockGradings)[number];
