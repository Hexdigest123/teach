import type { SourceKind } from '@teach/core';

/** What the parser needs to know about a file that was just stored. */
export interface UploadedSource {
	courseId: string;
	documentId: string;
	kind: SourceKind;
	mime: string;
	/** The key in storage, for the job that reads the file. Never sent to a browser. */
	storageKey: string;
}

export type SourceUploadHandler = (source: UploadedSource) => Promise<void> | void;

let handler: SourceUploadHandler | undefined;

/**
 * Where the parsing pipeline plugs in. Upload stores the file and leaves its row in state
 * `uploaded`; the job system registers a handler here at start-up that enqueues the parse
 * job. Until then nothing happens, and the row waits.
 */
export function setSourceUploadHandler(next: SourceUploadHandler | undefined): void {
	handler = next;
}

/**
 * Tells the pipeline about a new source. A handler that fails does not fail the upload: the
 * file is stored and the row stays `uploaded`, which is what a later retry looks for.
 */
export async function notifySourceUploaded(source: UploadedSource): Promise<boolean> {
	if (handler === undefined) return false;
	try {
		await handler(source);
		return true;
	} catch {
		return false;
	}
}
