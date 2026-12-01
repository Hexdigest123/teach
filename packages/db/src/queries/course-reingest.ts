import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attemptAsset, course, jobRun, sourceDocument, sourcePage } from '../schema';
import { rebuildGameOf } from './game-view';

/**
 * What a re-ingestion does to every table with a `course_id` column. A test reads the live schema
 * and fails when such a table is in neither list, so a new table needs a decision.
 *
 * `wiped`: removed for the course, in this order. The rows that refer to a study session or an
 * item without a cascade (`no action`) go first. Tables without a `course_id` (misconceptions,
 * review logs, the links of skills, verdicts, formal statements, the answers of sittings) follow
 * their parent by its foreign key.
 */
export const reingestWiped = [
	'mock_sitting',
	'attempt',
	'attempt_asset',
	'item_flag',
	'item_exposure',
	'xp_event',
	'badge_award',
	'path_pass',
	'skill_state',
	'study_session',
	'mock_exam_part',
	'mock_exam',
	'template_bulk_review',
	'item',
	'item_template',
	'unit',
	'skill_edge',
	'skill',
	'source_task',
	'source_chunk',
	'source_page',
	'document_draft',
	// The history of the pipeline: an identical job that succeeded would otherwise not run again.
	'job_run'
] as const;

/** Kept by a re-ingestion, with the reason. */
export const reingestKept = {
	source_document: 'the uploaded files themselves; their parse state is reset',
	course_member: 'who is in the course',
	enrollment: 'the study settings of each person',
	course_invitation: 'pending invitations to the course',
	board_membership: 'who shows on the board of the course',
	invitation: 'invitations to the instance',
	llm_call: 'the record of what was spent on models'
} as const;

/** The course has a job that a worker is running: it would write into the new content. */
export class CourseReingestBlocked extends Error {
	constructor(readonly running: number) {
		super(`the course has ${running} running jobs`);
		this.name = 'CourseReingestBlocked';
	}
}

export interface CourseReingest {
	/** The documents to parse again, in the order they were uploaded. */
	documents: { id: string; sha256: string; uploadedBy: string | null }[];
	/** Stored files of the removed rows (page images, photos), for the caller to remove. */
	keys: string[];
	counts: { documents: number; learners: number };
}

/**
 * Removes everything the files of a course produced and everything its learners did in it, keeps
 * the course, its people and its files, and sets the files back to `uploaded` and the course back
 * to `draft` (an archived course stays archived). The XP and badges of every learner who had any
 * are rebuilt from what remains in their other courses. Refuses while a job of the course runs.
 * The caller removes the returned files once this has committed, then queues the documents.
 */
export async function wipeCourseForReingest(
	db: Executor,
	courseId: string
): Promise<CourseReingest> {
	return db.transaction(async (tx) => {
		const [locked] = await tx
			.select({ status: course.status })
			.from(course)
			.where(eq(course.id, courseId))
			.for('update');
		if (!locked) return { documents: [], keys: [], counts: { documents: 0, learners: 0 } };

		const running = await tx
			.select({ id: jobRun.id })
			.from(jobRun)
			.where(and(eq(jobRun.courseId, courseId), eq(jobRun.status, 'running')));
		if (running.length > 0) throw new CourseReingestBlocked(running.length);

		const keys = new Set<string>();
		const pages = await tx
			.select({ key: sourcePage.imageKey })
			.from(sourcePage)
			.where(eq(sourcePage.courseId, courseId));
		for (const { key } of pages) if (key !== null) keys.add(key);
		const photos = await tx
			.select({ key: attemptAsset.storageKey })
			.from(attemptAsset)
			.where(eq(attemptAsset.courseId, courseId));
		for (const { key } of photos) if (key !== null) keys.add(key);

		const learners = (
			await tx.execute<{ user_id: string }>(sql`
				select user_id from xp_event where course_id = ${courseId}
				union select user_id from badge_award where course_id = ${courseId}
				union select user_id from attempt where course_id = ${courseId}
				union select user_id from study_session where course_id = ${courseId}`)
		).rows.map((row) => row.user_id);

		for (const table of reingestWiped) {
			await tx.execute(sql`delete from ${sql.identifier(table)} where course_id = ${courseId}`);
		}

		const documents = await tx
			.update(sourceDocument)
			.set({ parseStatus: 'uploaded', pageCount: null, parser: null, parserVersion: null })
			.where(eq(sourceDocument.courseId, courseId))
			.returning({
				id: sourceDocument.id,
				sha256: sourceDocument.sha256,
				uploadedBy: sourceDocument.uploadedBy,
				createdAt: sourceDocument.createdAt
			});
		documents.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
		if (locked.status !== 'archived') {
			await tx.update(course).set({ status: 'draft' }).where(eq(course.id, courseId));
		}

		for (const userId of learners) await rebuildGameOf(tx, userId);

		return {
			documents: documents.map(({ id, sha256, uploadedBy }) => ({ id, sha256, uploadedBy })),
			keys: [...keys],
			counts: { documents: documents.length, learners: learners.length }
		};
	});
}
