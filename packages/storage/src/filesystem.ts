import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { StorageError, type StorageDriver } from './driver';
import { keySegments } from './keys';

function isMissing(error: unknown): boolean {
	return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/**
 * Keeps files below one directory. A key becomes a path of its segments after the key has
 * been checked; the path is then resolved and must still lie inside the root, symbolic links
 * included, so that neither a crafted key nor a link planted in the tree reaches elsewhere.
 * Files are written to a temporary name and renamed, so a reader never sees half a file.
 */
export function createFilesystemDriver(rootDirectory: string): StorageDriver {
	let root: Promise<string> | undefined;
	const rootPath = (): Promise<string> =>
		(root ??= mkdir(rootDirectory, { recursive: true }).then(() => realpath(rootDirectory)));

	/** The path of a key, checked to lie inside the root. */
	async function pathOf(key: string): Promise<string> {
		const base = await rootPath();
		const path = join(base, ...keySegments(key));
		if (!path.startsWith(base + sep))
			throw new StorageError('invalid_key', 'The storage key is not valid');
		return path;
	}

	/** The directory exists, and after resolving links it is still inside the root. */
	async function insideRoot(path: string): Promise<void> {
		const base = await rootPath();
		let real: string;
		try {
			real = await realpath(path);
		} catch (error) {
			if (isMissing(error)) return;
			throw error;
		}
		if (real !== base && !real.startsWith(base + sep))
			throw new StorageError('invalid_key', 'The storage key is not valid');
	}

	function failed(error: unknown): StorageError {
		if (error instanceof StorageError) return error;
		if (isMissing(error)) return new StorageError('not_found', 'The file was not found');
		return new StorageError('failed', 'The file could not be handled', { cause: error });
	}

	return {
		async put(key, data) {
			try {
				const path = await pathOf(key);
				const directory = dirname(path);
				await mkdir(directory, { recursive: true });
				await insideRoot(directory);
				await insideRoot(path);
				const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
				try {
					await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
					await rename(temporary, path);
				} catch (error) {
					await rm(temporary, { force: true });
					throw error;
				}
			} catch (error) {
				throw failed(error);
			}
		},
		async read(key) {
			try {
				const path = await pathOf(key);
				await insideRoot(path);
				return new Uint8Array(await readFile(path));
			} catch (error) {
				throw failed(error);
			}
		},
		async open(key) {
			try {
				const path = await pathOf(key);
				await insideRoot(path);
				const { size, isFile } = await stat(path).then((s) => ({
					size: s.size,
					isFile: s.isFile()
				}));
				if (!isFile) throw new StorageError('not_found', 'The file was not found');
				const stream = Readable.toWeb(
					createReadStream(path)
				) as unknown as ReadableStream<Uint8Array>;
				return { stream, size };
			} catch (error) {
				throw failed(error);
			}
		},
		async size(key) {
			try {
				const path = await pathOf(key);
				await insideRoot(path);
				const found = await stat(path);
				return found.isFile() ? found.size : null;
			} catch (error) {
				if (isMissing(error)) return null;
				throw failed(error);
			}
		},
		async delete(key) {
			try {
				const path = await pathOf(key);
				await insideRoot(path);
				await rm(path, { force: true });
			} catch (error) {
				throw failed(error);
			}
		}
	};
}
