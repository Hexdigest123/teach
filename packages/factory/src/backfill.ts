import type { Db } from '@teach/db';
import { factorySkills, factoryTasks, skillTemplates } from '@teach/db';
import type { Enqueue, EnqueueOutcome } from '@teach/ingest';
import { skillMaterialHash } from './generate';
import { planUnits } from './plan';

/** The units a course made before them may lack: what `planUnits` plans since the research review. */
export type BackfillPurpose = 'practice' | 'worked_example';

export interface BackfillSkill {
	skillId: string;
	slug: string;
	/** Practice template, worked example with steps, or both. */
	missing: BackfillPurpose[];
	/** The input hash of the skill's generation job, as the course job would queue it. */
	materialHash: string;
}

/**
 * The approved skills of a course that lack a practice template or a worked example with
 * structured steps, read with the factory's own planner. Reads only; no model is asked.
 */
export async function backfillPlan(db: Db, courseId: string): Promise<BackfillSkill[]> {
	const found: BackfillSkill[] = [];
	for (const skill of await factorySkills(db, courseId)) {
		const [tasks, templates] = await Promise.all([
			factoryTasks(db, skill.id),
			skillTemplates(db, skill.id)
		]);
		const missing = planUnits({ tasks, templates })
			.map((unit) => unit.purpose)
			.filter(
				(purpose): purpose is BackfillPurpose =>
					purpose === 'practice' || purpose === 'worked_example'
			);
		if (missing.length === 0) continue;
		const materialHash = await skillMaterialHash({ db, courseId }, skill.id);
		if (materialHash === undefined) continue;
		found.push({ skillId: skill.id, slug: skill.slug, missing, materialHash });
	}
	return found;
}

/**
 * Queues the generation job of each skill of the plan (`factory.generate-skill`, the job the
 * course job queues), which plans and writes what is missing. The job is keyed by its input, so
 * queuing again while it waits, or after it ran on the same material, starts nothing new.
 */
export async function enqueueBackfill(
	enqueue: Enqueue,
	course: { id: string; ownerId: string },
	plan: readonly BackfillSkill[]
): Promise<Record<EnqueueOutcome, number>> {
	const counts: Record<EnqueueOutcome, number> = { queued: 0, pending: 0, done: 0 };
	for (const entry of plan) {
		const { outcome } = await enqueue(
			'factory.generate-skill',
			{ courseId: course.id, skillId: entry.skillId, materialHash: entry.materialHash },
			{ entityId: entry.skillId, courseId: course.id, userId: course.ownerId }
		);
		counts[outcome] += 1;
	}
	return counts;
}
