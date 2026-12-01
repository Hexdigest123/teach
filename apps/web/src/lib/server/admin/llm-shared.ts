import { fail, type RequestEvent } from '@sveltejs/kit';
import { listPasskeys, recordAudit, type Actor, type Db } from '@teach/db';
import type { ProviderKind } from '@teach/db';
import type { DiscoveryServices, Gateway, ProviderKeys } from '@teach/llm';
import type { JobSystem } from '@teach/jobs/queue';
import type { SessionUser } from '../auth/types.ts';

/** What the admin's model and job screens read of a request. */
export type LlmAdminEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress'
>;

export interface LlmAdminDeps {
	db: Db;
	/** The provider keys of the environment. Never sent to a page. */
	keys: () => ProviderKeys;
	/** Replaces the hosted addresses of the providers, for tests against a local mock. */
	baseUrls?: Partial<Record<ProviderKind, string>>;
	gateway: () => Gateway;
	/** The catalogue and the fetch settings of model discovery; without it, real ones with no cache. */
	discovery?: () => DiscoveryServices;
	jobs: () => Pick<JobSystem, 'enqueue'>;
	/** The check that the session confirmed itself in the last ten minutes; throws the 403 that asks for it. */
	stepUp: { require: (event: LlmAdminEvent) => Promise<void> };
	/** Who is behind the request, for the audit entries. */
	actorOf: (event: LlmAdminEvent) => Actor;
	now?: () => Date;
	/** How the worker sends background model calls (AI_BACKGROUND_MODE); live when absent. */
	backgroundMode?: () => 'batch' | 'live';
}

export const clock = (deps: LlmAdminDeps): Date => (deps.now ?? (() => new Date()))();

/**
 * Writes the audit entry of a change. `detail` never holds a key or a prompt:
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
	| 'provider_unavailable'
	| 'not_failed'
	| 'unknown_target'
	| 'failed';

const statuses: Record<Problem, number> = {
	invalid_form: 400,
	not_found: 404,
	provider_unavailable: 409,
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

/** What the confirmation dialog of a page needs: where the code goes, and whether a passkey can answer. */
export async function stepUpInfo(deps: LlmAdminDeps, admin: SessionUser) {
	return {
		email: admin.email,
		hasPasskey: (await listPasskeys(deps.db, admin.id)).length > 0
	};
}
