import { POLICY_V1 } from '../policy';
import type { GameAttempt, GameLog } from './types';
import { gameRules } from './rules';

export const RULES = gameRules(POLICY_V1);
export const rulesFor = () => RULES;

export const MINUTE = 60_000;
export const DAY = 86_400_000;
/** A Monday, 00:00 UTC. */
export const T0 = Date.UTC(2026, 0, 5);

export function attempt(overrides: Partial<GameAttempt> & { id: string }): GameAttempt {
	return {
		courseId: 'course-1',
		skillId: 'skill-1',
		itemId: `item-${overrides.id}`,
		mode: 'check',
		outcome: 'correct',
		confidence: null,
		skipped: false,
		submittedAt: new Date(T0),
		policyVersion: 1,
		...overrides
	};
}

export const emptyLog = (): GameLog => ({
	attempts: [],
	sessions: [],
	milestones: [],
	statusChanges: []
});

export const noFacts = { due: new Set<string>(), introducible: new Set<string>() };
