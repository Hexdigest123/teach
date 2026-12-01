import { utcDay } from '../schedule/time';
import type { LogAttempt } from './types';

/** Builders for tests: a log attempt with sensible defaults. Not used by the application. */
export const T0 = Date.UTC(2026, 0, 5, 9, 0, 0);
export const DAY = 86_400_000;

let counter = 0;

export function attempt(overrides: Partial<LogAttempt> & { day?: number } = {}): LogAttempt {
	const { day, ...rest } = overrides;
	const submittedAt = rest.submittedAt ?? new Date(T0 + (day ?? 0) * DAY);
	counter += 1;
	return {
		id: `a${String(counter).padStart(8, '0')}`,
		skillId: 's1',
		itemId: `i${counter}`,
		mode: 'check',
		outcome: 'correct',
		outcomeSource: 'key',
		confidence: 3,
		hintRung: 0,
		revealed: false,
		durationMs: 60_000,
		submittedAt,
		localDay: utcDay(submittedAt),
		itemLevel: 'apply',
		expectedSeconds: 60,
		tutored: false,
		skipped: false,
		...rest
	};
}
