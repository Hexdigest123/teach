import { fileURLToPath } from 'node:url';
import { parseEnv } from '@teach/config';
import type { Db } from '@teach/db';
import {
	DraftBusy,
	ModelFailure,
	courseChunkSetHash,
	createPdfiumReader,
	runDraftGraph,
	runExtractTasks,
	runMapTasks,
	runParse,
	runSegment,
	type Enqueue,
	type FileStore,
	type ModelGateway,
	type PdfReader,
	type StageContext
} from '@teach/ingest';
import { jobDefinitions, mailCourseProcessed, type InputOf } from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import {
	createDbStore,
	createGateway,
	providerKeysFromEnv,
	redisSpendCache,
	type ProviderKeys
} from '@teach/llm';
import { createFilesystemDriver } from '@teach/storage';
import { UnrecoverableError } from 'bullmq';
import { Redis } from 'ioredis';
import type { JobContext, JobHandlers } from '../handler';

/** What the ingestion handlers need from the outside. The tests bring their own. */
export interface IngestRuntime {
	storage: FileStore;
	pdfReader: () => Promise<PdfReader>;
	/** The gateway and the queue for a database. Made once per database. */
	forDb(db: Db): { gateway: ModelGateway; enqueue: Enqueue };
}

type IngestKind =
	| 'ingest.parse'
	| 'ingest.segment'
	| 'ingest.extract-tasks'
	| 'ingest.draft-graph'
	| 'ingest.map-tasks';

/**
 * A failure that waiting cannot cure ends the job at once: a budget that is reached (the
 * pipeline stays resumable: the row is put back into the queue when the budget is raised) and a
 * slot that is not set up. Anything else is retried by the queue.
 */
function translate(error: unknown): unknown {
	if (error instanceof ModelFailure && error.kind !== 'transient')
		return new UnrecoverableError(error.message);
	return error;
}

/** Queues the mail of the course; a failure to queue it never changes how the step ended. */
async function tellOwner(
	enqueue: Enqueue,
	courseId: string,
	userId: string | null,
	reason: 'drafted' | 'failed',
	token: string
): Promise<void> {
	try {
		await enqueue(
			mailCourseProcessed.kind,
			{ courseId, reason, token },
			{ entityId: courseId, courseId, userId }
		);
	} catch {
		// The mail is a courtesy; the processing view says the same.
	}
}

export function createIngestHandlers(
	runtime: IngestRuntime
): Pick<JobHandlers<typeof jobDefinitions>, IngestKind> {
	function handler<Kind extends IngestKind>(
		kind: Kind,
		run: (ctx: StageContext, input: InputOf<(typeof jobDefinitions)[Kind]>) => Promise<unknown>
	) {
		return async (context: JobContext<InputOf<(typeof jobDefinitions)[Kind]>>): Promise<void> => {
			const { gateway, enqueue } = runtime.forDb(context.db);
			const courseId = (context.input as { courseId: string }).courseId;
			const stage: StageContext = {
				db: context.db,
				courseId,
				userId: context.run.userId,
				jobRunId: context.run.id,
				gateway,
				storage: runtime.storage,
				pdfReader: runtime.pdfReader,
				enqueue,
				progress: (done, total) => context.progress(done, total),
				commit: (effect) => context.commit(effect)
			};
			try {
				const result = await run(stage, context.input);
				// A draft that added something is the end of a run: the owner is told, once the
				// other steps are done (NTF-1). Nothing new drafted, nothing to tell.
				if (kind === 'ingest.draft-graph') {
					const { chunkSetHash } = context.input as { chunkSetHash: string };
					if (result !== undefined)
						await tellOwner(enqueue, courseId, context.run.userId, 'drafted', chunkSetHash);
					// Material that arrived while this draft ran was waiting for the lock, and its
					// job may have given up retrying. The draft of what is there now is queued
					// again; a draft that gave up is put back, one that waits is left waiting.
					const current = await courseChunkSetHash(context.db, courseId);
					if (current !== chunkSetHash)
						await enqueue(
							'ingest.draft-graph',
							{ courseId, chunkSetHash: current },
							{ entityId: courseId, courseId, userId: context.run.userId }
						);
				}
			} catch (error) {
				const failure = translate(error);
				const last =
					failure instanceof UnrecoverableError ||
					context.attempt >= jobDefinitions[kind].retry.attempts;
				// A draft that waited in vain for another one is not a failure of the course: the
				// draft that held the lock queues it again when it ends.
				if (last && !(error instanceof DraftBusy))
					await tellOwner(enqueue, courseId, context.run.userId, 'failed', context.run.id);
				throw failure;
			}
		};
	}
	return {
		'ingest.parse': handler('ingest.parse', runParse),
		'ingest.segment': handler('ingest.segment', runSegment),
		'ingest.extract-tasks': handler('ingest.extract-tasks', runExtractTasks),
		'ingest.draft-graph': handler('ingest.draft-graph', runDraftGraph),
		'ingest.map-tasks': handler('ingest.map-tasks', runMapTasks)
	};
}

/**
 * The runtime of the worker process, made when the first ingestion job runs, so that a worker
 * without a storage directory still serves the other queues. Files are read
 * from the directory the web app writes to: STORAGE_DIR, or `apps/web/data/storage`, which is
 * where the web app's default (`data/storage` under its working directory) falls when it is
 * started from `apps/web`.
 */
export function defaultIngestRuntime(): IngestRuntime {
	let shared:
		| {
				storage: FileStore;
				redis: Redis;
				keys: ProviderKeys;
				redisUrl: string;
		  }
		| undefined;
	const made = new WeakMap<object, { gateway: ModelGateway; enqueue: Enqueue }>();
	let reader: Promise<PdfReader> | undefined;

	const open = () => {
		if (shared) return shared;
		const env = parseEnv(process.env, [
			'REDIS_URL',
			'MISTRAL_API_KEY',
			'ANTHROPIC_API_KEY',
			'STORAGE_DIR'
		]);
		const directory =
			env.STORAGE_DIR ?? fileURLToPath(new URL('../../../web/data/storage', import.meta.url));
		const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
		redis.on('error', () => {});
		shared = {
			storage: createFilesystemDriver(directory),
			redis,
			keys: providerKeysFromEnv(env),
			redisUrl: env.REDIS_URL
		};
		return shared;
	};

	return {
		get storage(): FileStore {
			return open().storage;
		},
		pdfReader: () => (reader ??= createPdfiumReader()),
		forDb(db) {
			const known = made.get(db);
			if (known) return known;
			const { redis, keys, redisUrl } = open();
			const system = createJobSystem({ db, redisUrl, definitions: jobDefinitions });
			const created = {
				gateway: createGateway({
					store: createDbStore({ db, keys, cache: redisSpendCache(redis) })
				}),
				enqueue: ((kind, input, target) => system.enqueue(kind, input, target)) as Enqueue
			};
			made.set(db, created);
			return created;
		}
	};
}
