import { and, eq, gt, isNull, lt, or, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	lease,
	llmRequest,
	type LlmRequestMode,
	type LlmRequestStatus,
	type StoredModelResponse
} from '../schema/llm-request';

export interface LlmRequestRow {
	hash: string;
	mode: LlmRequestMode;
	status: LlmRequestStatus;
	batchId: string | null;
	response: StoredModelResponse | null;
	errorCode: string | null;
}

export interface NewLlmRequest extends LlmRequestRow {
	provider: string;
	model: string;
	promptId: string;
	charged: boolean;
}

export async function findLlmRequest(
	db: Executor,
	hash: string
): Promise<LlmRequestRow | undefined> {
	const [row] = await db
		.select({
			hash: llmRequest.hash,
			mode: llmRequest.mode,
			status: llmRequest.status,
			batchId: llmRequest.batchId,
			response: llmRequest.response,
			errorCode: llmRequest.errorCode
		})
		.from(llmRequest)
		.where(eq(llmRequest.hash, hash));
	return row;
}

/** Writes the requests; a row with the same hash (a failed one, as a rule) is replaced. */
export async function recordLlmRequests(db: Executor, rows: NewLlmRequest[]): Promise<void> {
	if (rows.length === 0) return;
	const now = new Date();
	await db
		.insert(llmRequest)
		.values(
			rows.map((row) => ({
				hash: row.hash,
				provider: row.provider,
				model: row.model,
				promptId: row.promptId,
				mode: row.mode,
				status: row.status,
				batchId: row.batchId,
				response: row.response,
				errorCode: row.errorCode,
				chargedAt: row.charged ? now : null
			}))
		)
		.onConflictDoUpdate({
			target: llmRequest.hash,
			set: {
				provider: sql`excluded.provider`,
				model: sql`excluded.model`,
				promptId: sql`excluded.prompt_id`,
				mode: sql`excluded.mode`,
				status: sql`excluded.status`,
				batchId: sql`excluded.batch_id`,
				response: sql`excluded.response`,
				errorCode: sql`excluded.error_code`,
				chargedAt: sql`excluded.charged_at`,
				updatedAt: now
			}
		});
}

/**
 * The answers and failures of one batch. Only rows that still belong to the batch change: a
 * request that was sent again in another batch meanwhile keeps its newer state.
 */
export async function settleLlmRequests(
	db: Executor,
	batchId: string,
	outcomes: { hash: string; response?: StoredModelResponse; errorCode?: string }[]
): Promise<void> {
	if (outcomes.length === 0) return;
	await db.transaction(async (tx) => {
		for (const outcome of outcomes) {
			await tx
				.update(llmRequest)
				.set(
					outcome.response
						? { status: 'done', response: outcome.response, errorCode: null }
						: { status: 'failed', errorCode: outcome.errorCode ?? 'failed' }
				)
				.where(
					and(
						eq(llmRequest.hash, outcome.hash),
						eq(llmRequest.batchId, batchId),
						eq(llmRequest.status, 'pending')
					)
				);
		}
	});
}

/** Marks the answer as paid; true for the one call that did. */
export async function chargeLlmRequest(db: Executor, hash: string): Promise<boolean> {
	const rows = await db
		.update(llmRequest)
		.set({ chargedAt: new Date() })
		.where(and(eq(llmRequest.hash, hash), isNull(llmRequest.chargedAt)))
		.returning({ hash: llmRequest.hash });
	return rows.length > 0;
}

/**
 * Removes stored requests last touched before `before`. A request that still waits in a batch
 * stays until `pendingBefore`: a batch answers within a day, and one that never did is dead.
 * Returns how many went.
 */
export async function deleteOldLlmRequests(
	db: Executor,
	options: { before: Date; pendingBefore: Date }
): Promise<number> {
	const rows = await db
		.delete(llmRequest)
		.where(
			or(
				and(lt(llmRequest.updatedAt, options.before), sql`${llmRequest.status} <> 'pending'`),
				lt(llmRequest.updatedAt, options.pendingBefore)
			)
		)
		.returning({ hash: llmRequest.hash });
	return rows.length;
}

// ------------------------------------------------------------------ leases

/**
 * Takes the lease when nobody holds it, when it ran out, or when `holder` holds it already (a
 * job that runs again after its worker died). True when the caller holds it now.
 */
export async function takeLease(
	db: Executor,
	name: string,
	holder: string,
	ttlMs: number
): Promise<boolean> {
	const expiresAt = new Date(Date.now() + ttlMs);
	const rows = await db
		.insert(lease)
		.values({ name, holder, expiresAt })
		.onConflictDoUpdate({
			target: lease.name,
			set: { holder, expiresAt },
			setWhere: or(eq(lease.holder, holder), lt(lease.expiresAt, sql`now()`))
		})
		.returning({ holder: lease.holder });
	return rows[0]?.holder === holder;
}

/** Extends a lease the caller holds. False when it lost it meanwhile. */
export async function renewLease(
	db: Executor,
	name: string,
	holder: string,
	ttlMs: number
): Promise<boolean> {
	const rows = await db
		.update(lease)
		.set({ expiresAt: new Date(Date.now() + ttlMs) })
		.where(and(eq(lease.name, name), eq(lease.holder, holder)))
		.returning({ name: lease.name });
	return rows.length > 0;
}

/** True when `holder` holds the lease and it has not run out. */
export async function holdsLease(db: Executor, name: string, holder: string): Promise<boolean> {
	const rows = await db
		.select({ name: lease.name })
		.from(lease)
		.where(and(eq(lease.name, name), eq(lease.holder, holder), gt(lease.expiresAt, sql`now()`)));
	return rows.length > 0;
}

export async function releaseLease(db: Executor, name: string, holder: string): Promise<void> {
	await db.delete(lease).where(and(eq(lease.name, name), eq(lease.holder, holder)));
}
