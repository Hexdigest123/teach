import { deflateSync, inflateSync } from 'node:zlib';

/**
 * Makes a PNG smaller: reads the pixels, averages them down to the wanted size and writes a new
 * file. Written here because the task is small and the alternative is a native image library
 * on the server. It reads what phones and screenshots produce: 8 bits per channel, grey, grey
 * with alpha, RGB or RGBA, not interlaced. Anything else returns null and the caller keeps the
 * picture as it is.
 */

const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Colour type to channels per pixel, for the types this file reads. */
const channelsOf: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

const crcTable = (() => {
	const table = new Uint32Array(256);
	for (let n = 0; n < 256; n += 1) {
		let c = n;
		for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		table[n] = c >>> 0;
	}
	return table;
})();

export function crc32(bytes: Uint8Array): number {
	let c = 0xffffffff;
	for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

export interface PngHeader {
	width: number;
	height: number;
	bitDepth: number;
	colorType: number;
	interlace: number;
}

export function readPngHeader(bytes: Uint8Array): PngHeader | null {
	if (bytes.length < 33 || !signature.every((byte, index) => bytes[index] === byte)) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (view.getUint32(8) !== 13 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') {
		return null;
	}
	const width = view.getUint32(16);
	const height = view.getUint32(20);
	if (width === 0 || height === 0) return null;
	return {
		width,
		height,
		bitDepth: bytes[24]!,
		colorType: bytes[25]!,
		interlace: bytes[28]!
	};
}

function chunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
	out.set(data, 8);
	view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
	return out;
}

const paeth = (a: number, b: number, c: number): number => {
	const p = a + b - c;
	const pa = Math.abs(p - a);
	const pb = Math.abs(p - b);
	const pc = Math.abs(p - c);
	return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** The pixels of the picture, row after row, with the filters of the file undone. */
function unfilter(
	raw: Uint8Array,
	width: number,
	height: number,
	channels: number
): Uint8Array | null {
	const stride = width * channels;
	if (raw.length !== height * (stride + 1)) return null;
	const out = new Uint8Array(height * stride);
	for (let y = 0; y < height; y += 1) {
		const filter = raw[y * (stride + 1)]!;
		const source = y * (stride + 1) + 1;
		const row = y * stride;
		for (let x = 0; x < stride; x += 1) {
			const value = raw[source + x]!;
			const left = x >= channels ? out[row + x - channels]! : 0;
			const up = y > 0 ? out[row - stride + x]! : 0;
			const upLeft = y > 0 && x >= channels ? out[row - stride + x - channels]! : 0;
			let add: number;
			switch (filter) {
				case 0:
					add = 0;
					break;
				case 1:
					add = left;
					break;
				case 2:
					add = up;
					break;
				case 3:
					add = (left + up) >> 1;
					break;
				case 4:
					add = paeth(left, up, upLeft);
					break;
				default:
					return null;
			}
			out[row + x] = (value + add) & 0xff;
		}
	}
	return out;
}

/** Each new pixel is the mean of the rectangle of old pixels it covers. */
function average(
	pixels: Uint8Array,
	width: number,
	height: number,
	channels: number,
	newWidth: number,
	newHeight: number
): Uint8Array {
	const out = new Uint8Array(newWidth * newHeight * channels);
	const scaleX = width / newWidth;
	const scaleY = height / newHeight;
	for (let y = 0; y < newHeight; y += 1) {
		const y0 = Math.floor(y * scaleY);
		const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((y + 1) * scaleY)));
		for (let x = 0; x < newWidth; x += 1) {
			const x0 = Math.floor(x * scaleX);
			const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((x + 1) * scaleX)));
			const count = (y1 - y0) * (x1 - x0);
			for (let c = 0; c < channels; c += 1) {
				let sum = 0;
				for (let yy = y0; yy < y1; yy += 1) {
					for (let xx = x0; xx < x1; xx += 1) sum += pixels[(yy * width + xx) * channels + c]!;
				}
				out[(y * newWidth + x) * channels + c] = Math.round(sum / count);
			}
		}
	}
	return out;
}

/**
 * The picture scaled so that its longer edge is `maxEdge`, as a new PNG without any ancillary
 * chunk. Null when the file is of a kind that is not read here.
 */
export function downscalePng(
	bytes: Uint8Array,
	maxEdge: number
): { bytes: Uint8Array; width: number; height: number } | null {
	const header = readPngHeader(bytes);
	if (!header || header.bitDepth !== 8 || header.interlace !== 0) return null;
	const channels = channelsOf[header.colorType];
	if (channels === undefined) return null;
	const { width, height } = header;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

	const data: Uint8Array[] = [];
	let offset = 8;
	let ended = false;
	while (offset + 12 <= bytes.length) {
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) return null;
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		if (type === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
		offset = end;
		if (type === 'IEND') {
			ended = true;
			break;
		}
	}
	if (!ended || data.length === 0) return null;

	const expected = height * (width * channels + 1);
	let raw: Uint8Array;
	try {
		raw = inflateSync(Buffer.concat(data), { maxOutputLength: expected });
	} catch {
		return null;
	}
	const pixels = unfilter(raw, width, height, channels);
	if (!pixels) return null;

	const scale = Math.min(1, maxEdge / Math.max(width, height));
	const newWidth = Math.max(1, Math.round(width * scale));
	const newHeight = Math.max(1, Math.round(height * scale));
	const small =
		scale === 1 ? pixels : average(pixels, width, height, channels, newWidth, newHeight);

	const stride = newWidth * channels;
	const lines = new Uint8Array(newHeight * (stride + 1));
	for (let y = 0; y < newHeight; y += 1) {
		lines.set(small.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
	}
	const head = new Uint8Array(13);
	const headView = new DataView(head.buffer);
	headView.setUint32(0, newWidth);
	headView.setUint32(4, newHeight);
	head[8] = 8;
	head[9] = header.colorType;
	const parts = [
		Uint8Array.from(signature),
		chunk('IHDR', head),
		chunk('IDAT', deflateSync(lines, { level: 6 })),
		chunk('IEND', new Uint8Array(0))
	];
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return { bytes: out, width: newWidth, height: newHeight };
}
