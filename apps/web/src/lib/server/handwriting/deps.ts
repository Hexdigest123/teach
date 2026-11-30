import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { REDIS_URL } from '$app/env/private';
import { getDb } from '../connections.ts';
import { getStorage } from '../courses/services.ts';
import { getStudyDeps } from '../study/deps.ts';
import type { HandwritingDeps } from './service.ts';

let jobs: JobSystem | undefined;
let deps: HandwritingDeps | undefined;

const jobSystem = (): JobSystem =>
	(jobs ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions }));

/** What the photo routes use, made on first use: the build has no database to open. */
export function getHandwritingDeps(): HandwritingDeps {
	deps ??= {
		db: getDb(),
		storage: getStorage(),
		study: getStudyDeps(),
		async enqueueTranscribe({ captureId, userId, courseId }) {
			await jobSystem().enqueue(
				'handwriting.transcribe',
				{ captureId },
				{ entityId: captureId, userId, courseId }
			);
		}
	};
	return deps;
}

/** Lets go of the queue; the server calls it when it stops. */
export async function closeHandwritingDeps(): Promise<void> {
	const open = jobs;
	jobs = undefined;
	deps = undefined;
	await open?.close();
}
