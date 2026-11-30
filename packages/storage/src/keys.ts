import { StorageError } from './driver';

const segmentPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_KEY_LENGTH = 512;
const MAX_SEGMENTS = 12;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hashPattern = /^[0-9a-f]{64}$/;

/**
 * Splits a key into its segments and refuses anything that is not a plain relative path of
 * safe names: no empty segment, no `.` or `..`, no leading dot, slash-separated only, no
 * backslash, NUL or control character, and not too long.
 */
export function keySegments(key: string): string[] {
	if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH)
		throw new StorageError('invalid_key', 'The storage key is not valid');
	const segments = key.split('/');
	if (segments.length > MAX_SEGMENTS)
		throw new StorageError('invalid_key', 'The storage key is not valid');
	for (const segment of segments) {
		if (!segmentPattern.test(segment) || segment.includes('..'))
			throw new StorageError('invalid_key', 'The storage key is not valid');
	}
	return segments;
}

/** The key of an original source file. The extension comes from the sniffed type, never from the name. */
export function sourceKey(courseId: string, sha256: string, extension: string): string {
	if (
		!uuidPattern.test(courseId) ||
		!hashPattern.test(sha256) ||
		!/^[a-z0-9]{1,8}$/.test(extension)
	)
		throw new StorageError('invalid_key', 'The storage key is not valid');
	return `courses/${courseId}/sources/${sha256}/original.${extension}`;
}
