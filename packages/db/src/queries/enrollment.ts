import type { RequiresEdge } from '@teach/core';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { enrollment, skillEdge, type EnrollmentAccent } from '../schema';
import type { CourseSettings } from './skill-state';

/** What one person has set for one course. The defaults stand in until the row exists. */
export interface EnrollmentSettings {
	/** `YYYY-MM-DD`. */
	examDate: string | null;
	targetRetention: number;
	dailyMinutes: number;
	accent: EnrollmentAccent;
}

export const enrollmentDefaults: EnrollmentSettings = {
	examDate: null,
	targetRetention: 0.9,
	dailyMinutes: 20,
	accent: 'blue'
};

export async function getEnrollmentSettings(
	db: Executor,
	userId: string,
	courseId: string
): Promise<EnrollmentSettings> {
	const [row] = await db
		.select({
			examDate: enrollment.examDate,
			targetRetention: enrollment.targetRetention,
			dailyMinutes: enrollment.dailyMinutes,
			accent: enrollment.accent
		})
		.from(enrollment)
		.where(and(eq(enrollment.userId, userId), eq(enrollment.courseId, courseId)))
		.limit(1);
	return row ?? enrollmentDefaults;
}

/** Writes the settings of one person for one course, creating the enrolment when there is none. */
export async function saveEnrollmentSettings(
	db: Executor,
	userId: string,
	courseId: string,
	settings: EnrollmentSettings
): Promise<void> {
	await db
		.insert(enrollment)
		.values({ userId, courseId, ...settings })
		.onConflictDoUpdate({
			target: [enrollment.userId, enrollment.courseId],
			set: { ...settings, updatedAt: sql`now()` }
		});
}

/** Only the colour, for the colour choice on its own. */
export async function saveEnrollmentAccent(
	db: Executor,
	userId: string,
	courseId: string,
	accent: EnrollmentAccent
): Promise<void> {
	await db
		.insert(enrollment)
		.values({ userId, courseId, accent })
		.onConflictDoUpdate({
			target: [enrollment.userId, enrollment.courseId],
			set: { accent, updatedAt: sql`now()` }
		});
}

export interface SkillEdgeRow {
	from: string;
	to: string;
	type: 'requires' | 'confusable';
}

/** The approved edges of the course's skill graph, which are the ones learners see. */
export async function listSkillEdges(db: Executor, courseId: string): Promise<SkillEdgeRow[]> {
	const rows = await db
		.select({ from: skillEdge.fromSkillId, to: skillEdge.toSkillId, type: skillEdge.type })
		.from(skillEdge)
		.where(and(eq(skillEdge.courseId, courseId), eq(skillEdge.status, 'approved')))
		.orderBy(asc(skillEdge.type), asc(skillEdge.fromSkillId), asc(skillEdge.toSkillId));
	return rows.flatMap((row) =>
		row.type === 'requires' || row.type === 'confusable'
			? [{ from: row.from, to: row.to, type: row.type }]
			: []
	);
}

/** The `requires` edges only: what status derivation and the prerequisite gate read. */
export async function listRequiresEdges(db: Executor, courseId: string): Promise<RequiresEdge[]> {
	const edges = await listSkillEdges(db, courseId);
	return edges
		.filter((edge) => edge.type === 'requires')
		.map((edge) => ({ from: edge.from, to: edge.to }));
}

/**
 * What status derivation needs of the enrolment and the graph for one learner: the exam date,
 * the target retention and the edges. The recompute job and the settings screen both use it.
 */
export async function courseSettingsFor(
	db: Executor,
	userId: string,
	courseId: string
): Promise<CourseSettings> {
	const [settings, edges] = await Promise.all([
		getEnrollmentSettings(db, userId, courseId),
		listRequiresEdges(db, courseId)
	]);
	return { edges, examDate: settings.examDate, targetRetention: settings.targetRetention };
}
