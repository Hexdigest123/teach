// A zip archive without compression ("stored" entries), written by hand: about a hundred lines
// replace a dependency. Photos and PDFs are compressed already, and the JSON of an export is
// small. Not supported, and refused: entries or an archive of 4 GiB or more (zip64), and names
// that are empty or that could leave the folder they are extracted to.

const crcTable = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

export function crc32(data: Uint8Array): number {
	let crc = 0xffffffff;
	for (let index = 0; index < data.length; index++) {
		crc = crcTable[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

const LIMIT = 0xffffffff;

export class ZipError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'ZipError';
	}
}

/** MS-DOS date and time of a moment, which is what the format stores (2 second steps, from 1980). */
function dosDateTime(moment: Date): { date: number; time: number } {
	const year = Math.max(1980, moment.getUTCFullYear());
	return {
		date: ((year - 1980) << 9) | ((moment.getUTCMonth() + 1) << 5) | moment.getUTCDate(),
		time:
			(moment.getUTCHours() << 11) |
			(moment.getUTCMinutes() << 5) |
			Math.floor(moment.getUTCSeconds() / 2)
	};
}

function validName(name: string): boolean {
	return (
		name.length > 0 &&
		!name.startsWith('/') &&
		!name.includes('\\') &&
		!name.includes('\0') &&
		name.split('/').every((part) => part !== '..' && part !== '')
	);
}

interface Entry {
	name: Uint8Array;
	crc: number;
	size: number;
	offset: number;
	date: number;
	time: number;
}

/** Builds an archive in memory: `add` every file, then `finish`. */
export class ZipBuilder {
	readonly #parts: Uint8Array[] = [];
	readonly #entries: Entry[] = [];
	readonly #names = new Set<string>();
	#offset = 0;
	readonly #moment: ReturnType<typeof dosDateTime>;

	constructor(moment: Date = new Date()) {
		this.#moment = dosDateTime(moment);
	}

	/** The bytes written so far. */
	get size(): number {
		return this.#offset;
	}

	add(name: string, data: Uint8Array): void {
		if (!validName(name)) throw new ZipError('invalid_name');
		if (this.#names.has(name)) throw new ZipError('duplicate_name');
		if (data.length >= LIMIT || this.#offset + data.length + 1024 >= LIMIT) {
			throw new ZipError('too_large');
		}
		this.#names.add(name);
		const encoded = new TextEncoder().encode(name);
		const crc = crc32(data);
		const header = new DataView(new ArrayBuffer(30));
		header.setUint32(0, 0x04034b50, true);
		header.setUint16(4, 20, true); // version needed
		header.setUint16(6, 0x0800, true); // names are UTF-8
		header.setUint16(8, 0, true); // stored
		header.setUint16(10, this.#moment.time, true);
		header.setUint16(12, this.#moment.date, true);
		header.setUint32(14, crc, true);
		header.setUint32(18, data.length, true);
		header.setUint32(22, data.length, true);
		header.setUint16(26, encoded.length, true);
		header.setUint16(28, 0, true);
		this.#entries.push({
			name: encoded,
			crc,
			size: data.length,
			offset: this.#offset,
			...this.#moment
		});
		this.#push(new Uint8Array(header.buffer), encoded, data);
	}

	/** The archive. The builder is not used afterwards. */
	finish(): Uint8Array {
		const start = this.#offset;
		for (const entry of this.#entries) {
			const header = new DataView(new ArrayBuffer(46));
			header.setUint32(0, 0x02014b50, true);
			header.setUint16(4, 20, true); // made by
			header.setUint16(6, 20, true); // version needed
			header.setUint16(8, 0x0800, true);
			header.setUint16(10, 0, true);
			header.setUint16(12, entry.time, true);
			header.setUint16(14, entry.date, true);
			header.setUint32(16, entry.crc, true);
			header.setUint32(20, entry.size, true);
			header.setUint32(24, entry.size, true);
			header.setUint16(28, entry.name.length, true);
			header.setUint32(42, entry.offset, true);
			this.#push(new Uint8Array(header.buffer), entry.name);
		}
		const directory = this.#offset - start;
		if (this.#entries.length >= 0xffff || this.#offset + 22 >= LIMIT) {
			throw new ZipError('too_large');
		}
		const end = new DataView(new ArrayBuffer(22));
		end.setUint32(0, 0x06054b50, true);
		end.setUint16(8, this.#entries.length, true);
		end.setUint16(10, this.#entries.length, true);
		end.setUint32(12, directory, true);
		end.setUint32(16, start, true);
		this.#push(new Uint8Array(end.buffer));
		const archive = new Uint8Array(this.#offset);
		let at = 0;
		for (const part of this.#parts) {
			archive.set(part, at);
			at += part.length;
		}
		this.#parts.length = 0;
		return archive;
	}

	#push(...parts: Uint8Array[]): void {
		for (const part of parts) {
			this.#parts.push(part);
			this.#offset += part.length;
		}
	}
}
