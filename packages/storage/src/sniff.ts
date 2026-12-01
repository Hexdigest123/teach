/** The kinds of file a course accepts (docs 06, stage 1). */
export interface FileType {
	/** The extension that the stored file gets. It comes from here, never from the filename. */
	extension:
		'pdf' | 'png' | 'jpg' | 'tex' | 'md' | 'ipynb' | 'py' | 'zip' | 'txt' | 'csv' | 'yml' | 'json';
	mime: string;
	/** The extensions a filename may have for this type. */
	names: readonly string[];
	image: boolean;
}

const types = {
	pdf: { extension: 'pdf', mime: 'application/pdf', names: ['pdf'], image: false },
	png: { extension: 'png', mime: 'image/png', names: ['png'], image: true },
	jpg: { extension: 'jpg', mime: 'image/jpeg', names: ['jpg', 'jpeg'], image: true },
	zip: { extension: 'zip', mime: 'application/zip', names: ['zip'], image: false },
	tex: { extension: 'tex', mime: 'application/x-tex', names: ['tex'], image: false },
	md: { extension: 'md', mime: 'text/markdown', names: ['md', 'markdown'], image: false },
	ipynb: {
		extension: 'ipynb',
		mime: 'application/x-ipynb+json',
		names: ['ipynb'],
		image: false
	},
	py: { extension: 'py', mime: 'text/x-python', names: ['py'], image: false },
	txt: { extension: 'txt', mime: 'text/plain', names: ['txt'], image: false },
	csv: { extension: 'csv', mime: 'text/csv', names: ['csv'], image: false },
	yml: { extension: 'yml', mime: 'application/yaml', names: ['yml', 'yaml'], image: false },
	json: { extension: 'json', mime: 'application/json', names: ['json'], image: false }
} as const satisfies Record<string, FileType>;

/** The extensions of the accepted types, for the `accept` attribute of a file input. */
export const acceptedExtensions: readonly string[] = Object.values(types).flatMap((type) =>
	type.names.map((name) => `.${name}`)
);

export type SniffProblem = 'empty' | 'unsupported_type' | 'type_mismatch' | 'invalid_file';

export type Sniffed = { ok: true; type: FileType } | { ok: false; problem: SniffProblem };

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
	return signature.every((byte, index) => bytes[index] === byte);
}

function extensionOf(filename: string): string {
	const dot = filename.lastIndexOf('.');
	return dot < 0 ? '' : filename.slice(dot + 1).toLowerCase();
}

/** Text that a person wrote: valid UTF-8 without NUL bytes. */
function isText(bytes: Uint8Array): boolean {
	if (bytes.includes(0)) return false;
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(bytes);
		return true;
	} catch {
		return false;
	}
}

function parseJson(bytes: Uint8Array): unknown {
	try {
		return JSON.parse(new TextDecoder().decode(bytes));
	} catch {
		return undefined;
	}
}

/** A notebook is a JSON document with a list of cells. */
function isNotebook(bytes: Uint8Array): boolean {
	const parsed = parseJson(bytes);
	return (
		typeof parsed === 'object' &&
		parsed !== null &&
		'cells' in parsed &&
		Array.isArray(parsed.cells)
	);
}

/**
 * Decides what a file is from its first bytes, and accepts it only when its name agrees. A
 * file whose bytes say PDF and whose name says `.png` is refused, as is any file whose type is
 * not on the list. Text types have no signature: they must be valid UTF-8, and a notebook must
 * parse as one. The name never decides alone.
 */
export function sniffFile(filename: string, bytes: Uint8Array): Sniffed {
	if (bytes.length === 0) return { ok: false, problem: 'empty' };
	const extension = extensionOf(filename);

	let found: FileType | undefined;
	if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) found = types.pdf;
	else if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) found = types.png;
	else if (startsWith(bytes, [0xff, 0xd8, 0xff])) found = types.jpg;
	else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) found = types.zip;

	if (found !== undefined) {
		return found.names.includes(extension)
			? { ok: true, type: found }
			: { ok: false, problem: 'type_mismatch' };
	}

	const byName = Object.values(types).find(
		(type) =>
			!type.image &&
			type.extension !== 'pdf' &&
			type.extension !== 'zip' &&
			(type.names as readonly string[]).includes(extension)
	);
	if (byName === undefined) {
		// A name that claims a binary type without its signature is a mismatch, not an unknown type.
		const binary = Object.values(types).some((type) =>
			(type.names as readonly string[]).includes(extension)
		);
		return { ok: false, problem: binary ? 'type_mismatch' : 'unsupported_type' };
	}
	if (!isText(bytes)) return { ok: false, problem: 'type_mismatch' };
	if (byName.extension === 'ipynb' && !isNotebook(bytes))
		return { ok: false, problem: 'invalid_file' };
	if (byName.extension === 'json' && parseJson(bytes) === undefined)
		return { ok: false, problem: 'invalid_file' };
	return { ok: true, type: byName };
}
