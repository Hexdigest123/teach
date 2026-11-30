/**
 * Removes the metadata of an image: the places where a phone writes the position, the time
 * and the device. The picture itself is not touched, and the colour profile stays.
 * Returns null when the bytes are not a well-formed image of that kind.
 */

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const droppedPngChunks = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

export function stripPng(bytes: Uint8Array): Uint8Array | null {
	if (bytes.length < 8 || !pngSignature.every((byte, index) => bytes[index] === byte)) return null;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const parts: Uint8Array[] = [bytes.subarray(0, 8)];
	let offset = 8;
	let ended = false;
	while (offset < bytes.length) {
		if (offset + 12 > bytes.length) return null;
		const length = view.getUint32(offset);
		const end = offset + 12 + length;
		if (end > bytes.length) return null;
		const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
		if (!droppedPngChunks.has(type)) parts.push(bytes.subarray(offset, end));
		offset = end;
		if (type === 'IEND') {
			ended = true;
			break;
		}
	}
	return ended ? concat(parts) : null;
}

export function stripJpeg(bytes: Uint8Array): Uint8Array | null {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
	const parts: Uint8Array[] = [bytes.subarray(0, 2)];
	let offset = 2;
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) return null;
		const marker = bytes[offset + 1]!;
		if (marker === 0xff) {
			offset += 1;
			continue;
		}
		// Start of scan: the rest is the picture data up to the end of the file.
		if (marker === 0xda) {
			parts.push(bytes.subarray(offset));
			return concat(parts);
		}
		// Markers without a length.
		if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
			parts.push(bytes.subarray(offset, offset + 2));
			offset += 2;
			continue;
		}
		const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
		const end = offset + 2 + length;
		if (length < 2 || end > bytes.length) return null;
		// APP1 (Exif, XMP), APP13 (IPTC) and comments carry metadata; the other segments stay.
		const metadata = marker === 0xe1 || marker === 0xed || marker === 0xfe;
		if (!metadata) parts.push(bytes.subarray(offset, end));
		offset = end;
	}
	return null;
}

function concat(parts: Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let at = 0;
	for (const part of parts) {
		out.set(part, at);
		at += part.length;
	}
	return out;
}
