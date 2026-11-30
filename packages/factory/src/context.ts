import type { GatePorts } from '@teach/core';
import type { Db } from '@teach/db';
import type { Enqueue, ModelGateway } from '@teach/ingest';

/** What the factory needs from the outside. The worker and the tests bring their own. */
export interface FactoryContext {
	db: Db;
	courseId: string;
	/** The language of the course: its tasks, hints and solutions are written in it. */
	locale: 'de' | 'en';
	userId: string | null;
	jobRunId: string | null;
	gateway: ModelGateway;
	/** The verifier and the runner, and the validator model for G6 and G7 (`ports.models`). */
	ports: GatePorts;
	enqueue: Enqueue;
	clock: () => number;
	progress?: (done: number, total: number) => Promise<void>;
}

export function modelContext(ctx: FactoryContext, entityKind: string, entityId: string) {
	return {
		userId: ctx.userId,
		courseId: ctx.courseId,
		jobRunId: ctx.jobRunId,
		entityKind,
		entityId
	};
}
