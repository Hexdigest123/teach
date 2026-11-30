import { RUNNER_URL, VERIFIER_URL } from '$app/env/private';
import { defaultVerifierUrl } from '@teach/verify';
import { findCourse } from '@teach/db';
import { actorFromEvent } from '../auth/index.ts';
import { getDb } from '../connections.ts';
import type { AuthorDeps } from './access.ts';
import { connectGateServices } from './ports.ts';

const defaultRunnerUrl = 'http://127.0.0.1:8002';

/**
 * The real dependencies of the authoring routes. The role of a person comes from course
 * membership; until members exist, only the owner of a course may author in it.
 */
export function authorDeps(): AuthorDeps {
	const db = getDb();
	return {
		db,
		async roleOf(courseId, userId) {
			const course = await findCourse(db, courseId);
			return course?.ownerId === userId ? 'owner' : undefined;
		},
		gatePorts: () =>
			connectGateServices({
				verifierUrl: VERIFIER_URL ?? defaultVerifierUrl,
				runnerUrl: RUNNER_URL ?? defaultRunnerUrl
			}),
		actorOf: (event) => actorFromEvent(event)
	};
}
