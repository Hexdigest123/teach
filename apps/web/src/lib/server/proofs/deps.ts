import { assessProofJob } from '@teach/jobs';
import { getDb } from '../connections.ts';
import { jobSystem } from '../study/deps.ts';
import type { ProofDeps } from './service.ts';

let deps: ProofDeps | undefined;

/** The database and the queue of the proof screens; the queue is the one of the session player. */
export function getProofDeps(): ProofDeps {
	deps ??= {
		db: getDb(),
		async enqueueAssessments({ attemptId, userId, courseId }) {
			for (const assessor of ['grader', 'validator'] as const) {
				await jobSystem().enqueue(
					assessProofJob.kind,
					{ attemptId, assessor },
					{ entityId: attemptId, userId, courseId }
				);
			}
		}
	};
	return deps;
}
