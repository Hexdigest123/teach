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
/** A hash of the pages of a document after a person corrected one: the steps after the parse run again for it. */
const pagesHash = sha256.optional();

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
	input: z.object({ courseId: uuid, documentId: uuid, sha256, pagesHash }),
	retry: { attempts: 3, delayMs: 5_000 }
});

export const ingestExtractTasks = defineJob({
	kind: 'ingest.extract-tasks',
	queue: 'ingest',
	entityType: 'source_document',
	input: z.object({ courseId: uuid, documentId: uuid, sha256, pagesHash }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/** `chunkSetHash` covers the text of every chunk the graph can be drafted from. */
export const ingestDraftGraph = defineJob({
	kind: 'ingest.draft-graph',
	queue: 'ingest',
	entityType: 'course',
	// `after`: the draft that queued this one when it ended, for material that came in meanwhile.
	input: z.object({ courseId: uuid, chunkSetHash: sha256, after: uuid.optional() }),
	// Two drafts of one course do not run together: a draft that finds another one running ends
	// without drafting, and the running one queues the draft of the new material when it ends.
	retry: { attempts: 3, delayMs: 5_000 }
});

/** `skillSetHash` covers the approved skills, `taskSetHash` the tasks and their text. */
export const ingestMapTasks = defineJob({
	kind: 'ingest.map-tasks',
	queue: 'ingest',
	entityType: 'course',
	input: z.object({ courseId: uuid, skillSetHash: sha256, taskSetHash: sha256 }),
	retry: { attempts: 3, delayMs: 5_000 }
});

/**
 * The mail that says a course has been through the pipeline (NTF-1). `reason` is why it is
 * sent, `token` what makes one occasion: the chunk set of a draft, or the run that gave up. One
 * occasion is one mail, however often it is enqueued. The mail waits, by retrying, until no step
 * of the course is queued or running, so that it reports the end and not the middle.
 */
export const mailCourseProcessed = defineJob({
	kind: 'mail.course-processed',
	queue: 'mail',
	entityType: 'course',
	input: z.object({
		courseId: uuid,
		reason: z.enum(['drafted', 'failed']),
		token: z.string().min(1).max(128)
	}),
	retry: { attempts: 9, delayMs: 2_000 }
});
