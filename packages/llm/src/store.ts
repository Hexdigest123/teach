import {
	getModelSlot,
	insertLlmCall,
	listBudgets,
	monthBounds,
	spentInMonth,
	type BudgetScope,
	type BudgetStanding,
	type Executor,
	type NewLlmCall,
	type ProviderKind
} from '@teach/db';
import type { Keyring } from './crypto';
import type { ModelRole } from './types';

/** A slot with its provider and the key in the clear. It lives for one call and is never logged. */
export interface ResolvedSlot {
	role: ModelRole;
	providerId: string;
	providerLabel: string;
	kind: ProviderKind;
	baseUrl: string | null;
	enabled: boolean;
	model: string;
	/** The raw `params` of the slot; the gateway validates it. */
	params: unknown;
	apiKey: string;
}

export interface CallSubject {
	userId?: string | null;
	courseId?: string | null;
}

/** What the gateway needs from storage. The database implements it; tests use a memory one. */
export interface GatewayStore {
	/** Undefined when no slot is set for the role. Throws a KeyringError when the key cannot be read. */
	resolveSlot(role: ModelRole): Promise<ResolvedSlot | undefined>;
	standings(subject: CallSubject, now: Date): Promise<BudgetStanding[]>;
	record(call: NewLlmCall): Promise<string | undefined>;
}

/** The month-to-date counters that make the budget check fast (docs/05: `budget:` in Redis). */
export interface SpendCache {
	get(key: string): Promise<number | undefined>;
	set(key: string, value: number): Promise<void>;
	/** Adds to a counter that exists; does nothing when it does not. */
	add(key: string, amount: number): Promise<void>;
}

export function memorySpendCache(): SpendCache & { clear(): void } {
	const counters = new Map<string, number>();
	return {
		get: (key) => Promise.resolve(counters.get(key)),
		set: (key, value) => {
			counters.set(key, value);
			return Promise.resolve();
		},
		add: (key, amount) => {
			const current = counters.get(key);
			if (current !== undefined) counters.set(key, current + amount);
			return Promise.resolve();
		},
		clear: () => counters.clear()
	};
}

/** The slice of ioredis that the cache uses. */
export interface RedisLike {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
	eval(script: string, numberOfKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

const COUNTER_TTL_SECONDS = 40 * 24 * 3600;
const addIfExists =
	"if redis.call('exists', KEYS[1]) == 1 then return redis.call('incrby', KEYS[1], ARGV[1]) end return nil";

export function redisSpendCache(redis: RedisLike): SpendCache {
	return {
		get: async (key) => {
			const raw = await redis.get(key);
			return raw === null ? undefined : Number(raw);
		},
		set: async (key, value) => {
			await redis.set(key, String(value), 'EX', COUNTER_TTL_SECONDS);
		},
		add: async (key, amount) => {
			await redis.eval(addIfExists, 1, key, amount);
		}
	};
}

function counterKey(now: Date, scope: BudgetScope, scopeId: string | null): string {
	const month = monthBounds(now).start.toISOString().slice(0, 7);
	return `budget:${month}:${scope}:${scopeId ?? '-'}`;
}

/**
 * The database store. Spending is summed from `llm_call`; with a cache, the sum is read
 * once per month and scope and then counted up as calls are logged. A cache that loses its
 * keys is rebuilt from the log on the next check.
 */
export function createDbStore(options: {
	db: Executor;
	keyring: Keyring;
	cache?: SpendCache;
	now?: () => Date;
}): GatewayStore {
	const { db, keyring, cache } = options;
	const clock = options.now ?? (() => new Date());

	return {
		async resolveSlot(role) {
			const slot = await getModelSlot(db, role);
			if (!slot) return undefined;
			return {
				role,
				providerId: slot.provider.id,
				providerLabel: slot.provider.label,
				kind: slot.provider.kind,
				baseUrl: slot.provider.baseUrl,
				enabled: slot.provider.enabled,
				model: slot.model,
				params: slot.params,
				apiKey: keyring.decrypt(slot.provider.apiKeyCiphertext, slot.provider.keyVersion)
			};
		},

		async standings(subject, now) {
			const applicable = (await listBudgets(db)).filter(
				(row) =>
					row.scope === 'instance' ||
					(row.scope === 'user' && row.scopeId === (subject.userId ?? undefined)) ||
					(row.scope === 'course' && row.scopeId === (subject.courseId ?? undefined))
			);
			return Promise.all(
				applicable.map(async (row) => {
					const key = counterKey(now, row.scope, row.scopeId);
					let spent = await cache?.get(key);
					if (spent === undefined) {
						spent = await spentInMonth(db, row, now);
						await cache?.set(key, spent);
					}
					return {
						scope: row.scope,
						scopeId: row.scopeId,
						limitMicroUsd: row.limitMicroUsd,
						spentMicroUsd: spent
					};
				})
			);
		},

		async record(call) {
			const id = await insertLlmCall(db, call);
			if (cache && call.costMicroUsd > 0) {
				const now = call.createdAt ?? clock();
				const scopes: [BudgetScope, string | null][] = [['instance', null]];
				if (call.userId) scopes.push(['user', call.userId]);
				if (call.courseId) scopes.push(['course', call.courseId]);
				await Promise.all(
					scopes.map(([scope, scopeId]) =>
						cache.add(counterKey(now, scope, scopeId), call.costMicroUsd)
					)
				);
			}
			return id;
		}
	};
}
