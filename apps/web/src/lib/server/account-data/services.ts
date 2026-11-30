import { REDIS_URL } from '$app/env/private';
import { recordAudit } from '@teach/db';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { getAuth, getAuthServices, signOutFromEvent } from '../auth/index.ts';
import { addressOf } from '../auth/client-ip.ts';
import { getDb } from '../connections.ts';
import { getStorage } from '../courses/services.ts';
import type { AccountDataDeps } from './account-data.ts';

let jobs: JobSystem | undefined;
const jobSystem = (): JobSystem =>
	(jobs ??= createJobSystem({ db: getDb(), redisUrl: REDIS_URL, definitions: jobDefinitions }));

/** What the routes of the account data use, made on first use: the build has no database to open. */
export function accountDataDeps(): AccountDataDeps {
	const services = getAuthServices();
	return {
		db: getDb(),
		storage: getStorage(),
		stepUp: services.stepUp,
		audit: (event, entry) => services.auditor.fromEvent(event, entry),
		auditAnonymous: (event, entry) =>
			recordAudit(getDb(), {
				actorId: null,
				ipHash: services.auditor.hashAddress(addressOf(event)),
				...entry
			}),
		async enqueueExport({ exportId, userId }) {
			await jobSystem().enqueue('account.export', { exportId }, { entityId: exportId, userId });
		},
		async endSessions(event, userId) {
			const auth = getAuth();
			const { internalAdapter } = await auth.$context;
			// The sessions are in Redis; the rows of the table went with the account.
			await internalAdapter.deleteUserSessions(userId);
			// This browser: ends its session and clears the cookie on the answer. The account is gone,
			// so a failure here leaves a cookie that no longer leads anywhere.
			await signOutFromEvent(event).catch(() => undefined);
		}
	};
}

/** Lets go of the queue; the server calls it when it stops. */
export async function closeAccountDataDeps(): Promise<void> {
	const open = jobs;
	jobs = undefined;
	await open?.close();
}
