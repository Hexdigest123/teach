import { createHash } from 'node:crypto';
import { noopScanner, type VirusScanner } from './scan';
import { sniffFile, type FileType, type SniffProblem } from './sniff';
import { stripJpeg, stripPng } from './strip';

export type UploadProblem = SniffProblem | 'too_large' | 'infected';

/** A file that was checked and is ready to be stored. */
export interface PreparedFile {
	/** The name as a person sees it: no folders, no control characters. */
	filename: string;
	type: FileType;
	/** The bytes to store: an image has lost its metadata. */
	bytes: Uint8Array;
	sha256: string;
}

export type Prepared = { ok: true; file: PreparedFile } | { ok: false; problem: UploadProblem };

const MAX_NAME_LENGTH = 200;

/** The last part of the name, in normal form, without control characters or direction marks. */
export function cleanFilename(name: string): string {
	const last = name.split(/[\\/]/).pop() ?? '';
	const cleaned = last
		.normalize('NFC')
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '');
	if (cleaned === '') return 'file';
	if (cleaned.length <= MAX_NAME_LENGTH) return cleaned;
	const dot = cleaned.lastIndexOf('.');
	const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
	return cleaned.slice(0, MAX_NAME_LENGTH - extension.length) + extension;
}

export interface PrepareOptions {
	/** The largest file in bytes. */
	maxBytes: number;
	scanner?: VirusScanner;
}

/**
 * Checks one uploaded file: size, then type by its first bytes against its name, then the
 * virus scan, then the removal of image metadata. Only a file that passes all of these may be
 * stored, under the hash of the bytes that are stored.
 */
export async function prepareUpload(
	input: { filename: string; bytes: Uint8Array },
	options: PrepareOptions
): Promise<Prepared> {
	if (input.bytes.length > options.maxBytes) return { ok: false, problem: 'too_large' };
	const filename = cleanFilename(input.filename);
	const sniffed = sniffFile(filename, input.bytes);
	if (!sniffed.ok) return sniffed;

	const scan = await (options.scanner ?? noopScanner).scan({ filename, bytes: input.bytes });
	if (!scan.clean) return { ok: false, problem: 'infected' };

	let bytes = input.bytes;
	if (sniffed.type.image) {
		const stripped = sniffed.type.extension === 'png' ? stripPng(bytes) : stripJpeg(bytes);
		if (stripped === null) return { ok: false, problem: 'invalid_file' };
		bytes = stripped;
	}
	const sha256 = createHash('sha256').update(bytes).digest('hex');
	return { ok: true, file: { filename, type: sniffed.type, bytes, sha256 } };
}
