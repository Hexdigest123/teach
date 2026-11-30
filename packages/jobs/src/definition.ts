import type { z } from 'zod';
import type { QueueName } from './queues';

/** How a failed attempt is retried: `attempts` in all, waiting `delayMs`, then twice that, and so on. */
export interface RetryPolicy {
	attempts: number;
	delayMs: number;
}

export interface JobDefinition<Kind extends string = string, Input = unknown> {
	readonly kind: Kind;
	readonly queue: QueueName;
	/** What the entity of the job is: a `source`, an `item`, a `course`. */
	readonly entityType: string;
	/** The input is checked against this when it is enqueued and again when it runs. */
	readonly input: z.ZodType<Input>;
	readonly retry: RetryPolicy;
}

export interface JobSpec<Kind extends string, Schema extends z.ZodType> {
	kind: Kind;
	queue: QueueName;
	entityType: string;
	input: Schema;
	retry?: Partial<RetryPolicy>;
}

export const defaultRetry: RetryPolicy = { attempts: 3, delayMs: 5_000 };

export function defineJob<Kind extends string, Schema extends z.ZodType>(
	spec: JobSpec<Kind, Schema>
): JobDefinition<Kind, z.output<Schema>> {
	const retry = { ...defaultRetry, ...spec.retry };
	if (!Number.isInteger(retry.attempts) || retry.attempts < 1) {
		throw new RangeError(`${spec.kind}: attempts must be a positive integer`);
	}
	if (!Number.isFinite(retry.delayMs) || retry.delayMs < 0) {
		throw new RangeError(`${spec.kind}: delayMs must not be negative`);
	}
	return {
		kind: spec.kind,
		queue: spec.queue,
		entityType: spec.entityType,
		input: spec.input as z.ZodType<z.output<Schema>>,
		retry
	};
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the input type varies per kind
export type AnyJobDefinition = JobDefinition<string, any>;

/** The definitions of a set of jobs, by kind. */
export type JobDefinitions<Defs extends readonly AnyJobDefinition[]> = {
	[D in Defs[number] as D['kind']]: D;
};

export type InputOf<D> = D extends JobDefinition<string, infer Input> ? Input : never;

/** A registry of definitions. Kinds are unique. */
export function defineJobs<const Defs extends readonly AnyJobDefinition[]>(
	...definitions: Defs
): JobDefinitions<Defs> {
	const registry: Record<string, AnyJobDefinition> = {};
	for (const definition of definitions) {
		if (Object.hasOwn(registry, definition.kind)) {
			throw new Error(`two jobs are called ${definition.kind}`);
		}
		registry[definition.kind] = definition;
	}
	return registry as JobDefinitions<Defs>;
}
