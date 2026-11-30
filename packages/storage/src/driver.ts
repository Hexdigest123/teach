/** Why a storage operation did not happen. The message never contains a path. */
export type StorageErrorCode = 'invalid_key' | 'not_found' | 'too_large' | 'failed';

export class StorageError extends Error {
	readonly code: StorageErrorCode;

	constructor(code: StorageErrorCode, message: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = 'StorageError';
		this.code = code;
	}
}

/**
 * Where files are kept. A key is a path of segments such as
 * `courses/{course_id}/sources/{sha256}/original.pdf`; the driver decides what that means
 * on its disk or in its bucket, and refuses any key that could point outside its root.
 * Nothing here knows about people or courses: who may read a key is decided before the call.
 */
export interface StorageDriver {
	/** Writes the bytes. Writing a key that exists replaces it, atomically. */
	put(key: string, data: Uint8Array): Promise<void>;
	/** The bytes of a key, or a `not_found` error. */
	read(key: string): Promise<Uint8Array>;
	/** A stream of the bytes of a key, with its size, or a `not_found` error. */
	open(key: string): Promise<{ stream: ReadableStream<Uint8Array>; size: number }>;
	/** The size of a key in bytes, or null when there is none. */
	size(key: string): Promise<number | null>;
	/** Removes a key. A key that does not exist is not an error. */
	delete(key: string): Promise<void>;
}
