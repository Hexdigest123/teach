/**
 * What the handwriting pipeline needs to know of a JPEG without decoding it: its size and the
 * way a phone says it was held. Both are read from the markers of the file.
 */

export function readJpegSize(bytes: Uint8Array): { width: number; height: number } | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	let offset = 2;
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) return null;
		const marker = bytes[offset + 1]!;
		if (marker === 0xff) {
			offset += 1;
			continue;
		}
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			offset += 2;
			continue;
		}
		const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
		if (length < 2) return null;
		// The frame header: every start of frame except the tables that share the range.
		const frame =
			marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
		if (frame) {
			if (offset + 9 > bytes.length) return null;
			const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
			const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
			return width > 0 && height > 0 ? { width, height } : null;
		}
		if (marker === 0xda) return null;
		offset += 2 + length;
	}
	return null;
}

/** The orientation tag of the Exif block, 1 to 8, or 1 when there is none. */
export function readJpegOrientation(bytes: Uint8Array): number {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
	let offset = 2;
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) return 1;
		const marker = bytes[offset + 1]!;
		if (marker === 0xff) {
			offset += 1;
			continue;
		}
		if (marker === 0xda || marker === 0xd9) return 1;
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			offset += 2;
			continue;
		}
		const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
		if (length < 2 || offset + 2 + length > bytes.length) return 1;
		if (marker === 0xe1) {
			const found = orientationOf(bytes.subarray(offset + 4, offset + 2 + length));
			if (found !== null) return found;
		}
		offset += 2 + length;
	}
	return 1;
}

function orientationOf(segment: Uint8Array): number | null {
	const exif = [0x45, 0x78, 0x69, 0x66, 0, 0];
	if (segment.length < 14 || !exif.every((byte, index) => segment[index] === byte)) return null;
	const tiff = segment.subarray(6);
	const little = tiff[0] === 0x49 && tiff[1] === 0x49;
	if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return null;
	const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
	const first = view.getUint32(4, little);
	if (first + 2 > tiff.length) return null;
	const count = view.getUint16(first, little);
	for (let i = 0; i < count; i += 1) {
		const entry = first + 2 + i * 12;
		if (entry + 12 > tiff.length) return null;
		if (view.getUint16(entry, little) === 0x0112 && view.getUint16(entry + 2, little) === 3) {
			const value = view.getUint16(entry + 8, little);
			return value >= 1 && value <= 8 ? value : null;
		}
	}
	return null;
}

/**
 * An Exif block that holds the orientation and nothing else: no position, no time, no device.
 * A browser and a vision model both turn the picture upright by it, and stripping every tag
 * would leave a photo taken in portrait lying on its side.
 */
export function orientationSegment(orientation: number): Uint8Array {
	const body = [
		0x45,
		0x78,
		0x69,
		0x66,
		0,
		0, // "Exif"
		0x4d,
		0x4d,
		0x00,
		0x2a,
		0,
		0,
		0,
		8, // big endian, first IFD at 8
		0,
		1, // one entry
		0x01,
		0x12,
		0,
		3,
		0,
		0,
		0,
		1,
		0,
		orientation,
		0,
		0, // orientation, SHORT, one value
		0,
		0,
		0,
		0 // no next IFD
	];
	const length = body.length + 2;
	return Uint8Array.from([0xff, 0xe1, length >> 8, length & 0xff, ...body]);
}

/** Puts the orientation block right after the start of the image. */
export function withOrientation(bytes: Uint8Array, orientation: number): Uint8Array {
	if (orientation < 2 || orientation > 8) return bytes;
	const segment = orientationSegment(orientation);
	const out = new Uint8Array(bytes.length + segment.length);
	out.set(bytes.subarray(0, 2), 0);
	out.set(segment, 2);
	out.set(bytes.subarray(2), 2 + segment.length);
	return out;
}
