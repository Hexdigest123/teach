import {
	ALGORITHM,
	replayLearner,
	type LearnerTrace,
	type PolicyParams,
	type RequiresEdge,
	type ReviewOutcome,
	type SittingOutcome
} from '@teach/core';
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, mockSitting, reviewLog, skill } from '../schema';
import { courseSettingsFor } from './enrollment';
import { LearningError } from './learning-error';
import { getPolicy } from './policy';
import { loadCourseSnapshot, loadSkillLog } from './skill-state';

/**
 * Queries of the validity reports (docs/03, "Validity reports"). They read the log of every
 * learner of a course; what leaves this module is either a trace for the pure reports in
 * `@teach/core` or a count. The screens show aggregates only, never one person's answers.
 */

/** The people who have answered anything in a course. */
export async function listCourseLearnerIds(db: Executor, courseId: string): Promise<string[]> {
	const rows = await db
		.selectDistinct({ userId: attempt.userId })
		.from(attempt)
		.where(eq(attempt.courseId, courseId))
		.orderBy(asc(attempt.userId));
	return rows.map((row) => row.userId);
}

export interface CourseTraces {
	/** One trace per learner, unnamed. */
	traces: LearnerTrace[];
	skillIds: string[];
	edges: RequiresEdge[];
}

/**
 * Replays the log of every learner of the course under the course's policy (`policyVersion`,
 * never the latest), with each learner's own exam date and target retention, and returns what
 * the reports count. Throws when the course's policy is not stored.
 */
export async function loadCourseTraces(
	db: Executor,
	courseId: string,
	policyVersion: number
): Promise<CourseTraces> {
	const policy = await getPolicy(db, policyVersion);
	if (!policy) throw new LearningError('policy_missing', 'the policy is missing');
	const learners = await listCourseLearnerIds(db, courseId);
	const traces: LearnerTrace[] = [];
	let skillIds: string[] = [];
	let edges: RequiresEdge[] = [];
	for (const userId of learners) {
		const settings = await courseSettingsFor(db, userId, courseId);
		const course = await loadCourseSnapshot(db, courseId, settings);
		skillIds = course.skills.map((entry) => entry.id);
		edges = [...course.edges];
		const log = await loadSkillLog(db, { userId, courseId });
		traces.push(replayLearner(log, course, policy.params as unknown as PolicyParams));
	}
	if (learners.length === 0) {
		const course = await loadCourseSnapshot(db, courseId);
		skillIds = course.skills.map((entry) => entry.id);
	}
	return { traces, skillIds, edges };
}

/**
 * The scheduled checks of a course under the FSRS-6 schedule: the stability the card had before
 * each, the days since the previous review and the grade. A first review has no stability before.
 */
export async function listReviewOutcomes(db: Executor, courseId: string): Promise<ReviewOutcome[]> {
	const rows = await db
		.select({
			stabilityBefore: sql<number | null>`(${reviewLog.stateBefore} ->> 'stability')::float8`,
			elapsedDays: reviewLog.elapsedDays,
			grade: reviewLog.grade
		})
		.from(reviewLog)
		.innerJoin(skill, eq(skill.id, reviewLog.skillId))
		.where(and(eq(skill.courseId, courseId), eq(reviewLog.algorithm, ALGORITHM)));
	return rows.map((row) => ({
		stabilityBefore: row.stabilityBefore === null ? null : Number(row.stabilityBefore),
		elapsedDays: row.elapsedDays,
		grade: row.grade
	}));
}

const numberIn = (value: unknown): number | null =>
	typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * The graded mock sittings of a course: the band shown when each started and the share of the
 * points it got, in whole percent. A sitting whose stored band lacks an edge is left out.
 */
export async function listSittingOutcomes(
	db: Executor,
	courseId: string
): Promise<SittingOutcome[]> {
	const rows = await db
		.select({
			band: mockSitting.predictedBand,
			points: mockSitting.pointsAwarded,
			total: mockSitting.totalPoints
		})
		.from(mockSitting)
		.where(and(eq(mockSitting.courseId, courseId), isNotNull(mockSitting.gradedAt)));
	return rows.flatMap((row) => {
		const band = row.band as Record<string, unknown>;
		const low = numberIn(band.low);
		const high = numberIn(band.high);
		const expected = numberIn(band.expected);
		if (low === null || high === null || expected === null || row.points === null) return [];
		if (row.total <= 0) return [];
		return [{ low, high, expected, percent: (row.points / row.total) * 100 }];
	});
}
