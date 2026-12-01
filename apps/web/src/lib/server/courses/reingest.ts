import { fail, type RequestEvent } from '@sveltejs/kit';
import { CourseReingestBlocked, wipeCourseForReingest, type Db } from '@teach/db';
import type { StorageDriver } from '@teach/storage';
import type { EventAudit } from '../auth/audit.ts';
import { requireOwner, type CourseEvent } from './access.ts';

export type ReingestEvent = CourseEvent & Pick<RequestEvent, 'getClientAddress'>;

export interface ReingestDeps {
	db: Db;
	storage: StorageDriver;
	enqueue: (
		kind: string,
		input: unknown,
		target: { entityId: string; courseId: string; userId: string | null }
	) => Promise<unknown>;
	audit: (event: ReingestEvent, entry: EventAudit) => Promise<void>;
}

/** Why a re-ingestion was refused: the title was not typed, a job still runs, or it failed. */
export type ReingestProblem = 'confirmation' | 'busy' | 'failed';

const refuse = (status: number, problem: ReingestProblem) =>
	fail(status, { form: 'reingest' as const, problem });

/**
 * Builds the course again from its files, for the owner: the title has to be typed (the check
 * that this is meant), then everything the files produced and everything learners did in the
 * course is removed in one transaction, the files of the removed rows are deleted, and every file
 * goes back into the queue to be parsed. A file that cannot be queued stays `uploaded`.
 */
export async function reingestCourseAction(
	deps: ReingestDeps,
	event: ReingestEvent,
	courseId: string
) {
	const { membership } = await requireOwner(deps.db, event, courseId);
	const data = await event.request.formData().catch(() => new FormData());
	const typed = data.get('title');
	if (typeof typed !== 'string' || typed.trim() !== membership.course.title.trim()) {
		return refuse(400, 'confirmation');
	}

	let wiped;
	try {
		wiped = await wipeCourseForReingest(deps.db, courseId);
	} catch (cause) {
		if (cause instanceof CourseReingestBlocked) return refuse(409, 'busy');
		return refuse(500, 'failed');
	}

	// The files go before the queue: the parser writes the page images under the same names.
	let filesFailed = 0;
	for (const key of wiped.keys) {
		await deps.storage.delete(key).catch(() => {
			filesFailed++;
		});
	}
	let queueFailed = 0;
	for (const document of wiped.documents) {
		await deps
			.enqueue(
				'ingest.parse',
				{ courseId, documentId: document.id, sha256: document.sha256 },
				{ entityId: document.id, courseId, userId: document.uploadedBy }
			)
			.catch(() => {
				queueFailed++;
			});
	}

	await deps.audit(event, {
		action: 'course.reingest',
		entityType: 'course',
		entityId: courseId,
		detail: { ...wiped.counts, files_failed: filesFailed, queue_failed: queueFailed }
	});
	return {
		form: 'reingest' as const,
		queued: wiped.documents.length - queueFailed,
		queueFailed
	};
}
