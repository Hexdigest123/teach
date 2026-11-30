import { REDIS_URL, RUNNER_URL, VERIFIER_URL } from '$app/env/private';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { createVerifierClient } from '@teach/verify';
import { RunnerClient } from '@teach/verify/runner';
import { llmAdminDeps } from '../admin/llm-services.ts';
import { getDb } from '../connections.ts';
import type { StudyDeps } from './service.ts';

const defaultRunnerUrl = 'http://127.0.0.1:8002';

let jobs: JobSystem | undefined;
let deps: StudyDeps | undefined;

/** The queue of the check jobs, opened when the first check needs it. */
export function jobSystem(): JobSystem {
	jobs ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions });
	return jobs;
}

/** The database, the verifier, the runner and the queue of the session player. */
export function getStudyDeps(): StudyDeps {
	deps ??= {
		db: getDb(),
		check: {
			verifier: createVerifierClient({ baseUrl: VERIFIER_URL }),
			runner: new RunnerClient({ baseUrl: RUNNER_URL ?? defaultRunnerUrl })
		},
		gateway: () => llmAdminDeps().gateway(),
		async enqueueCheck({ attemptId, userId, courseId }) {
			await jobSystem().enqueue(
				'study.check',
				{ attemptId },
				{ entityId: attemptId, userId, courseId }
			);
		},
		async enqueueExplanation({ attemptId, userId, courseId, locale }) {
			await jobSystem().enqueue(
				'explain.attempt',
				{ attemptId, locale },
				{ entityId: attemptId, userId, courseId }
			);
		}
	};
	return deps;
}

/** Lets go of the queue; the server calls it when it stops. */
export async function closeStudyDeps(): Promise<void> {
	const open = jobs;
	jobs = undefined;
	deps = undefined;
	await open?.close();
}
