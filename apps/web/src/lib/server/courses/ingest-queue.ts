import { REDIS_URL } from '$app/env/private';
import { findSourceDocument } from '@teach/db';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { getDb } from '../connections.ts';
import { setSourceUploadHandler } from './parse-hook.ts';

let system: JobSystem | undefined;

function getJobSystem(): JobSystem {
	system ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions });
	return system;
}

/**
 * Connects the upload to the ingestion pipeline: a stored file is put in the queue to be parsed.
 * The job is keyed by the file and its hash, so storing the same file again, or calling this
 * twice, queues nothing new; the progress goes to the uploader's event channel and the course's.
 * A failure here leaves the file in state `uploaded`, which is what a retry looks for.
 */
export function startIngestQueue(): void {
	setSourceUploadHandler(async (source) => {
		const document = await findSourceDocument(getDb(), source.courseId, source.documentId);
		if (document === undefined) return;
		await getJobSystem().enqueue(
			'ingest.parse',
			{ courseId: document.courseId, documentId: document.id, sha256: document.sha256 },
			{ entityId: document.id, courseId: document.courseId, userId: document.uploadedBy }
		);
	});
}

export async function closeIngestQueue(): Promise<void> {
	const open = system;
	system = undefined;
	await open?.close();
}
