import { REDIS_URL } from '$app/env/private';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { getDb } from '../connections.ts';
import type { ReviewDeps } from './review.ts';

let jobs: JobSystem | undefined;
let deps: ReviewDeps | undefined;

/** The database and the queue of the review screen, opened when first needed. */
export function reviewDeps(): ReviewDeps {
	deps ??= {
		db: getDb(),
		async enqueueAuthoring({ templateId, courseId, userId, locale, meantTrivial }) {
			jobs ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions });
			await jobs.enqueue(
				'lean.statement.author',
				{ templateId, locale, meantTrivial },
				{ entityId: templateId, userId, courseId }
			);
		}
	};
	return deps;
}
