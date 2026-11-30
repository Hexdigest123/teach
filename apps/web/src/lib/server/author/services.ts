import { RUNNER_URL, VERIFIER_URL } from '$app/env/private';
import { defaultVerifierUrl } from '@teach/verify';
import { actorFromEvent } from '../auth/index.ts';
import { getDb } from '../connections.ts';
import { memberRole, type AuthorDeps } from './access.ts';
import { approvalFollowUp } from '../templates-review/follow-up.ts';
import { reviewJobs } from '../templates-review/publish.ts';
import { connectGateServices } from './ports.ts';

const defaultRunnerUrl = 'http://127.0.0.1:8002';

/** The real dependencies of the authoring routes. The role of a person comes from course membership. */
export function authorDeps(): AuthorDeps {
	const db = getDb();
	return {
		db,
		roleOf: memberRole(db),
		gatePorts: () =>
			connectGateServices({
				verifierUrl: VERIFIER_URL ?? defaultVerifierUrl,
				runnerUrl: RUNNER_URL ?? defaultRunnerUrl
			}),
		actorOf: (event) => actorFromEvent(event),
		afterApprove: approvalFollowUp(db, reviewJobs)
	};
}
