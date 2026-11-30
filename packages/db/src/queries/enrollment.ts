import type { RequiresEdge } from '@teach/core';
import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { enrollment, type EnrollmentAccent } from '../schema';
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

/**
 * The approved edges of the course's skill graph, which are the ones learners see. The graph
 * tables come with the ingestion pipeline; until `skill_edge` exists in the database there are
 * no edges, and every skill stands alone.
 */
export async function listSkillEdges(db: Executor, courseId: string): Promise<SkillEdgeRow[]> {
	const present = await db.execute<{ present: string | null }>(
		sql`select to_regclass('public.skill_edge')::text as present`
	);
	if (present.rows[0]?.present == null) return [];
	const rows = await db.execute<{ from: string; to: string; type: SkillEdgeRow['type'] }>(
		sql`select from_skill_id as "from", to_skill_id as "to", type from skill_edge
			where course_id = ${courseId} and status = 'approved'
			order by type, from_skill_id, to_skill_id`
	);
	return rows.rows.map((row) => ({ from: row.from, to: row.to, type: row.type }));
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
