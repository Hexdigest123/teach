import type {
	BandCalibration,
	EdgeValidity,
	InferenceAccuracy,
	MasteryEquity,
	RecallCalibration,
	SkillCurve
} from '@teach/core';

/**
 * The validity reports of a course, for the people who build it: counts and rates over all
 * learners, never one person's answers. A rate below the minimum of answers is null.
 */
export interface ValidityReport {
	/** Answers a rate needs before it is shown. */
	minimum: number;
	/** Learners whose log was counted. */
	learners: number;
	equity: MasteryEquity;
	curves: (SkillCurve & { name: string })[];
	edges: (EdgeValidity & { fromName: string; toName: string })[];
	inferences: InferenceAccuracy[];
	recall: RecallCalibration;
	band: BandCalibration;
}
