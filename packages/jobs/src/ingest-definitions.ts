import { z } from 'zod';
import { defineJob } from './definition';

/**
 * The jobs of the ingestion pipeline (docs 06, stages 2 to 6). Each is keyed by what it works
 * on and a hash of its input, so that a document that has been through a stage is not put
 * through it again: the input of a per-document job holds the file's hash, the input of a
 * per-course job holds a hash of the material it reads.
 */

const uuid = z.uuid();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

export const ingestParse = defineJob({
	kind: 'ingest.parse',
	queue: 'ingest',
	entityType: 'source_document',
	input: z.object({ courseId: uuid, documentId: uuid, sha256 }),
	retry: { attempts: 3, delayMs: 5_000 }
});

export const ingestSegment = defineJob({
	kind: 'ingest.segment',
	queue: 'ingest',
	entityType: 'source_document',
	input: z.object({ courseId: uuid, documentId: uuid, sha256 }),
	retry: { attempts: 3, delayMs: 5_000 }
});

export const ingestExtractTasks = defineJob({
	kind: 'ingest.extract-tasks',
	queue: 'ingest',
	entityType: 'source_document',
	input: z.object({ courseId: uuid, documentId: uuid, sha256 }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/** `chunkSetHash` covers the text of every chunk the graph can be drafted from. */
export const ingestDraftGraph = defineJob({
	kind: 'ingest.draft-graph',
	queue: 'ingest',
	entityType: 'course',
	input: z.object({ courseId: uuid, chunkSetHash: sha256 }),
	// Two drafts of one course do not run together; the second waits, by retrying.
	retry: { attempts: 8, delayMs: 5_000 }
});

/** `skillSetHash` covers the approved skills, `taskSetHash` the tasks and their text. */
export const ingestMapTasks = defineJob({
	kind: 'ingest.map-tasks',
	queue: 'ingest',
	entityType: 'course',
	input: z.object({ courseId: uuid, skillSetHash: sha256, taskSetHash: sha256 }),
	retry: { attempts: 3, delayMs: 5_000 }
});
