import type { LearnerStatus, OutcomeSource } from '@teach/core';

/**
 * What the skill components read of a skill. It is the shape of `SkillView` on the server, kept
 * here by its fields so that a component never imports server code.
 */
export interface PathSkill {
	id: string;
	name: string;
	status: LearnerStatus;
	fragile: boolean;
	inferred: boolean;
	selfAssessed: boolean;
	returnsInDays: number | null;
	returnProgress: number | null;
	needs: { id: string; name: string }[];
	sources: OutcomeSource[];
}

export interface PathStage {
	stage: number;
	skills: PathSkill[];
}
