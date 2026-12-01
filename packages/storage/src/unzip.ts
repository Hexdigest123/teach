// Reads a zip archive that a person uploaded: the central directory, then each entry on
// demand, stored or deflated (node:zlib). About a hundred lines replace a dependency. Refused:
// zip64, archives split over disks, encrypted entries and other compression methods. Every
// size the archive declares is checked before anything is inflated, and an entry may not
// inflate to more than it declared.

import { inflateRawSync } from 'node:zlib';
import { crc32, ZipError } from './zip';

export interface ZipLimits {
	/** The most entries, folders included. */
	maxEntries: number;
	/** The most bytes of all entries together, as the archive declares them. */
	maxTotalBytes: number;
}

/** One file of an archive. Folders are not listed. */
export interface ZipMember {
	/** The path inside the archive: `/` between folders, no empty, `.` or `..` parts. */
	path: string;
	/** The size it declares once inflated. */
	size: number;
	/** The bytes; throws a ZipError when the entry cannot be read or is not what it declares. */
	read(): Uint8Array;
}

export type ZipRead =
	{ ok: true; members: ZipMember[] } | { ok: false; problem: 'invalid_file' | 'too_large' };

const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The name as it was meant: UTF-8 when flagged or when it decodes as such, else Latin-1. */
function decodeName(raw: Uint8Array, utf8: boolean): string {
	let name: string;
	try {
		name = new TextDecoder('utf-8', { fatal: !utf8 }).decode(raw);
	} catch {
		name = new TextDecoder('latin1').decode(raw);
	}
	return name.normalize('NFC');
}

function cleanPath(name: string): string {
	return name
		.replace(/\\/g, '/')
		.split('/')
		.filter((part) => part !== '' && part !== '.' && part !== '..')
		.join('/');
}

function findEnd(view: DataView): number {
	const last = view.byteLength - 22;
	for (let at = last; at >= Math.max(0, last - 0xffff); at--) {
		if (view.getUint32(at, true) === END) return at;
	}
	return -1;
}

export function readZip(bytes: Uint8Array, limits: ZipLimits): ZipRead {
	const invalid = { ok: false, problem: 'invalid_file' } as const;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (bytes.length < 22) return invalid;
	const end = findEnd(view);
	if (end < 0) return invalid;
	if (view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0) return invalid;
	const count = view.getUint16(end + 10, true);
	const directorySize = view.getUint32(end + 12, true);
	const directoryStart = view.getUint32(end + 16, true);
	if (count === 0xffff || directoryStart === 0xffffffff) return invalid;
	if (directoryStart + directorySize > end) return invalid;
	if (count > limits.maxEntries) return { ok: false, problem: 'too_large' };

	const members: ZipMember[] = [];
	let total = 0;
	let at = directoryStart;
	for (let index = 0; index < count; index++) {
		if (at + 46 > end || view.getUint32(at, true) !== CENTRAL) return invalid;
		const flags = view.getUint16(at + 8, true);
		const method = view.getUint16(at + 10, true);
		const crc = view.getUint32(at + 16, true);
		const packed = view.getUint32(at + 20, true);
		const size = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const next =
			at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
		const local = view.getUint32(at + 42, true);
		if (next > end) return invalid;
		const rawName = bytes.subarray(at + 46, at + 46 + nameLength);
		at = next;

		if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) return invalid;
		const name = decodeName(rawName, (flags & 0x0800) !== 0);
		if (name.endsWith('/') || name.endsWith('\\')) continue;
		const path = cleanPath(name);
		if (path === '') return invalid;
		total += size;
		if (total > limits.maxTotalBytes) return { ok: false, problem: 'too_large' };

		members.push({
			path,
			size,
			read() {
				if ((flags & 0x0001) !== 0) throw new ZipError('encrypted');
				if (method !== 0 && method !== 8) throw new ZipError('unsupported_method');
				if (local + 30 > bytes.length || view.getUint32(local, true) !== LOCAL)
					throw new ZipError('invalid_entry');
				const start =
					local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
				if (start + packed > bytes.length) throw new ZipError('invalid_entry');
				const data = bytes.subarray(start, start + packed);
				let out: Uint8Array;
				if (method === 0) out = data;
				else {
					try {
						out = new Uint8Array(inflateRawSync(data, { maxOutputLength: Math.max(size, 1) }));
					} catch {
						throw new ZipError('invalid_entry');
					}
				}
				if (out.length !== size || crc32(out) !== crc) throw new ZipError('invalid_entry');
				return out;
			}
		});
	}
	return { ok: true, members };
}

/**
 * What an archive carries without anyone having put it there: the resource forks of macOS
 * (`__MACOSX/`, `._name`, `.DS_Store`), other hidden files, compiled Python and the thumbnail
 * caches of Windows. It is left out without a word.
 */
export function isArchiveClutter(path: string): boolean {
	const parts = path.split('/');
	const name = (parts.at(-1) ?? '').toLowerCase();
	return (
		parts.some((part) => part.startsWith('.') || part === '__MACOSX' || part === '__pycache__') ||
		/\.py[co]$/.test(name) ||
		name === 'thumbs.db' ||
		name === 'desktop.ini'
	);
}
