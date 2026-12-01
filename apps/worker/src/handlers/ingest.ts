import { fileURLToPath } from 'node:url';
import { parseEnv } from '@teach/config';
import type { Db } from '@teach/db';
import {
	DraftBusy,
	ModelFailure,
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
import { enqueueCourseGeneration } from '@teach/factory';
import {
	factoryUnits,
	factoryUnitsInput,
	jobDefinitions,
	mailCourseProcessed,
	type InputOf
} from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import { BatchWaitInterrupted } from '@teach/llm';
import { createFilesystemDriver } from '@teach/storage';
import { UnrecoverableError } from 'bullmq';
import type { JobContext, JobHandlers } from '../handler';
import { backgroundGateway } from './gateway';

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
				commit: (effect) =>
					context.commit(async (tx) => {
						await effect?.(tx);
						// The tasks are mapped to the approved skills: the factory writes their templates
						// (docs/06, stage 7), queued in the mapping's own transaction so that the course
						// is never done with neither. The job is keyed by the material it hashes here.
						// The approved skills are grouped into units again in the same transaction, so
						// that approving skills regroups the lesson path (docs/12).
						if (kind === 'ingest.map-tasks') {
							await enqueueCourseGeneration({
								db: tx,
								courseId,
								userId: context.run.userId,
								enqueue
							});
							await enqueue(factoryUnits.kind, await factoryUnitsInput(tx, courseId), {
								entityId: courseId,
								courseId,
								userId: context.run.userId
							});
						}
					})
			};
			try {
				let result: unknown;
				try {
					result = await run(stage, context.input);
				} catch (error) {
					// Another draft of the course runs. It queues a draft of whatever came in while it
					// ran when it ends, so this one has nothing to do and is not a failure.
					if (kind === 'ingest.draft-graph' && error instanceof DraftBusy) return;
					throw error;
				}
				// A draft that added something is the end of a run: the owner is told, once the
				// other steps are done (NTF-1). Nothing new drafted, nothing to tell.
				// Material that came in while it ran is queued by the draft itself (runDraftGraph).
				if (kind === 'ingest.draft-graph' && result !== undefined) {
					const { chunkSetHash } = context.input as { chunkSetHash: string };
					await tellOwner(enqueue, courseId, context.run.userId, 'drafted', chunkSetHash);
				}
			} catch (error) {
				const failure = translate(error);
				const last =
					failure instanceof UnrecoverableError ||
					context.attempt >= jobDefinitions[kind].retry.attempts;
				// A wait for a batch that a shutdown interrupted goes on after the restart.
				if (last && !(error instanceof BatchWaitInterrupted))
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
	let shared: { storage: FileStore; redisUrl: string } | undefined;
	const made = new WeakMap<object, { gateway: ModelGateway; enqueue: Enqueue }>();
	let reader: Promise<PdfReader> | undefined;

	const open = () => {
		if (shared) return shared;
		const env = parseEnv(process.env, ['REDIS_URL', 'STORAGE_DIR']);
		const directory =
			env.STORAGE_DIR ?? fileURLToPath(new URL('../../../web/data/storage', import.meta.url));
		shared = { storage: createFilesystemDriver(directory), redisUrl: env.REDIS_URL };
		return shared;
	};

	return {
		get storage(): FileStore {
			return open().storage;
		},
		pdfReader: () =>
			(reader ??= createPdfiumReader({
				python: parseEnv(process.env, ['PARSER_PYTHON']).PARSER_PYTHON
			})),
		forDb(db) {
			const known = made.get(db);
			if (known) return known;
			const { redisUrl } = open();
			const system = createJobSystem({ db, redisUrl, definitions: jobDefinitions });
			const created = {
				// Ingestion and the task factory are background work: batched in production.
				gateway: backgroundGateway(db),
				enqueue: ((kind, input, target) => system.enqueue(kind, input, target)) as Enqueue
			};
			made.set(db, created);
			return created;
		}
	};
}
