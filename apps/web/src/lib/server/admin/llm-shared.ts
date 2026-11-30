import { fail, type RequestEvent } from '@sveltejs/kit';
import { listPasskeys, recordAudit, type Actor, type Db } from '@teach/db';
import type { DiscoveryServices, Gateway, Keyring } from '@teach/llm';
import type { JobSystem } from '@teach/jobs/queue';
import type { SessionUser } from '../auth/types.ts';

/** What the admin's model and job screens read of a request. */
export type LlmAdminEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress'
>;

export interface LlmAdminDeps {
	db: Db;
	/** The master keys. Throws a KeyringError when MASTER_KEY is not set. */
	keyring: () => Keyring;
	gateway: () => Gateway;
	/** The catalogue and the fetch settings of model discovery; without it, real ones with no cache. */
	discovery?: () => DiscoveryServices;
	jobs: () => Pick<JobSystem, 'enqueue'>;
	/** The check that the session confirmed itself in the last ten minutes; throws the 403 that asks for it. */
	stepUp: { require: (event: LlmAdminEvent) => Promise<void> };
	/** Who is behind the request, for the audit entries. */
	actorOf: (event: LlmAdminEvent) => Actor;
	now?: () => Date;
}

export const clock = (deps: LlmAdminDeps): Date => (deps.now ?? (() => new Date()))();

/**
 * Writes the audit entry of a change. `detail` never holds a key, a ciphertext or a prompt:
 * callers pass names, ids and numbers only.
 */
export async function audit(
	deps: LlmAdminDeps,
	event: LlmAdminEvent,
	admin: SessionUser,
	entry: { action: string; entityType: string; entityId?: string; detail?: Record<string, unknown> }
): Promise<void> {
	await recordAudit(deps.db, {
		actorId: admin.id,
		action: entry.action,
		entityType: entry.entityType,
		entityId: entry.entityId,
		detail: entry.detail,
		ipHash: deps.actorOf(event).ipHash
	});
}

/** The reasons an action did nothing. The page says them in words; the word is all that travels. */
export type Problem =
	| 'invalid_form'
	| 'not_found'
	| 'label_taken'
	| 'provider_in_use'
	| 'no_master_key'
	| 'key_unreadable'
	| 'base_url_private'
	| 'not_failed'
	| 'unknown_target'
	| 'failed';

const statuses: Record<Problem, number> = {
	invalid_form: 400,
	not_found: 404,
	label_taken: 409,
	provider_in_use: 409,
	no_master_key: 503,
	key_unreadable: 409,
	base_url_private: 400,
	not_failed: 409,
	unknown_target: 400,
	failed: 500
};

export function refuse<Form extends string>(
	form: Form,
	problem: Problem,
	extra: Record<string, unknown> = {}
) {
	return fail(statuses[problem], { form, problem, ...extra });
}

export function text(data: FormData, name: string, max = 300): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** The key as typed: not trimmed inside, only at its ends, and as long as a key can be. */
export function secret(data: FormData, name: string): string {
	const value = data.get(name);
	return typeof value === 'string' ? value.trim().slice(0, 600) : '';
}

/** What the confirmation dialog of a page needs: where the code goes, and whether a passkey can answer. */
export async function stepUpInfo(deps: LlmAdminDeps, admin: SessionUser) {
	return {
		email: admin.email,
		hasPasskey: (await listPasskeys(deps.db, admin.id)).length > 0
	};
}
