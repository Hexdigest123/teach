import { deflateSync, inflateSync } from 'node:zlib';
import { crc32 } from './png';

/** Helpers that build small pictures for the tests; nothing here is used by the product. */

const concat = (parts: Uint8Array[]): Uint8Array => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
};

export function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

/**
 * A PNG of the given pixels with the given filter on every row, so that the decoder is tried
 * on all five. `extra` chunks are written before the image data, as a phone writes its text.
 */
export function makePng(
	width: number,
	height: number,
	channels: 1 | 2 | 3 | 4,
	pixel: (x: number, y: number, c: number) => number,
	options: { filter?: (y: number) => number; extra?: Uint8Array[] } = {}
): Uint8Array {
	const stride = width * channels;
	const rows: number[][] = Array.from({ length: height }, (_, y) =>
		Array.from(
			{ length: stride },
			(_, i) => pixel(Math.floor(i / channels), y, i % channels) & 0xff
		)
	);
	const raw = new Uint8Array(height * (stride + 1));
	for (let y = 0; y < height; y += 1) {
		const filter = options.filter?.(y) ?? 0;
		raw[y * (stride + 1)] = filter;
		for (let x = 0; x < stride; x += 1) {
			const left = x >= channels ? rows[y]![x - channels]! : 0;
			const up = y > 0 ? rows[y - 1]![x]! : 0;
			const upLeft = y > 0 && x >= channels ? rows[y - 1]![x - channels]! : 0;
			const p = left + up - upLeft;
			const pa = Math.abs(p - left);
			const pb = Math.abs(p - up);
			const pc = Math.abs(p - upLeft);
			const predictor = [
				0,
				left,
				up,
				(left + up) >> 1,
				pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft
			][filter]!;
			raw[y * (stride + 1) + 1 + x] = (rows[y]![x]! - predictor) & 0xff;
		}
	}
	const head = new Uint8Array(13);
	const view = new DataView(head.buffer);
	view.setUint32(0, width);
	view.setUint32(4, height);
	head[8] = 8;
	head[9] = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
	return concat([
		Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		pngChunk('IHDR', head),
		...(options.extra ?? []),
		pngChunk('IDAT', deflateSync(raw)),
		pngChunk('IEND', new Uint8Array(0))
	]);
}

/**
 * The picture of a phone: the given JPEG with an Exif block that holds the orientation, a
 * position, a time and a device. The block is what has to be gone after the upload.
 */
export function withPhoneExif(jpeg: Uint8Array, orientation: number): Uint8Array {
	const text = (value: string) => [...new TextEncoder().encode(`${value}\0`)];
	const make = text('SECRET-PHONE-MAKE');
	const when = text('2026:11:30 08:15:00');
	const gps = text('GPS-LATITUDE-48.137');
	const entry = (tag: number, type: number, count: number, value: number) => [
		tag >> 8,
		tag & 0xff,
		type >> 8,
		type & 0xff,
		0,
		0,
		count >> 8,
		count & 0xff,
		(value >> 24) & 0xff,
		(value >> 16) & 0xff,
		(value >> 8) & 0xff,
		value & 0xff
	];
	// Big endian TIFF: header, IFD0 with three entries, then the strings.
	const ifdAt = 8;
	const dataAt = ifdAt + 2 + 3 * 12 + 4;
	const body = [
		0x4d,
		0x4d,
		0,
		0x2a,
		0,
		0,
		0,
		ifdAt,
		0,
		3,
		...entry(0x010f, 2, make.length, dataAt),
		...entry(0x0112, 3, 1, orientation << 16),
		...entry(0x8825, 2, gps.length, dataAt + make.length + when.length),
		0,
		0,
		0,
		0,
		...make,
		...when,
		...gps
	];
	const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...body];
	const length = payload.length + 2;
	const segment = Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...payload]);
	return concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

export const contains = (bytes: Uint8Array, text: string): boolean =>
	Buffer.from(bytes).includes(Buffer.from(text));

/** The pixels of a PNG whose rows have no filter, which is what the downscaler writes. */
export function decodeUnfiltered(png: Uint8Array): {
	width: number;
	height: number;
	pixels: number[];
} {
	const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
	const width = view.getUint32(16);
	const height = view.getUint32(20);
	const channels = { 0: 1, 4: 2, 2: 3, 6: 4 }[png[25]!]!;
	const data: Uint8Array[] = [];
	for (let offset = 8; offset < png.length;) {
		const length = view.getUint32(offset);
		const type = String.fromCharCode(...png.subarray(offset + 4, offset + 8));
		if (type === 'IDAT') data.push(png.subarray(offset + 8, offset + 8 + length));
		offset += 12 + length;
	}
	const raw = inflateSync(Buffer.concat(data));
	const stride = width * channels;
	const pixels: number[] = [];
	for (let y = 0; y < height; y += 1) {
		if (raw[y * (stride + 1)] !== 0) throw new Error('the rows are filtered');
		pixels.push(...raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
	}
	return { width, height, pixels };
}
