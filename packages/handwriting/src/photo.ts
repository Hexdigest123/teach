import { createHash } from 'node:crypto';
import { prepareUpload, type VirusScanner } from '@teach/storage';
import { readJpegOrientation, readJpegSize, withOrientation } from './jpeg';
import { downscalePng, readPngHeader } from './png';

/** What a photo may be: the file as it arrives, and the longest edge that is kept. */
export const photoLimits = {
	maxBytes: 12 * 1024 * 1024,
	/** No picture of a page needs more; larger ones are brought down to this. */
	maxEdge: 2000,
	/** A decoded picture of this many pixels is the most that is read. */
	maxPixels: 60_000_000,
	/** The pages of one answer. */
	maxPages: 4
} as const;

export type PhotoProblem =
	'empty' | 'not_an_image' | 'too_large' | 'too_many_pixels' | 'infected' | 'invalid_file';

export interface PreparedPhoto {
	/** What is stored: without position, time or device. */
	bytes: Uint8Array;
	mediaType: 'image/jpeg' | 'image/png';
	extension: 'jpg' | 'png';
	sha256: string;
	width: number;
	height: number;
	/** The pixels were scaled down here. A JPEG is not; the browser scales those before it uploads. */
	resized: boolean;
}

export type PhotoResult = { ok: true; photo: PreparedPhoto } | { ok: false; problem: PhotoProblem };

function kindOf(bytes: Uint8Array): 'jpg' | 'png' | null {
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
	if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
		return 'png';
	return null;
}

/**
 * Makes an uploaded photo ready to store: JPEG or PNG by its first bytes (the name does not
 * count), at most the limits above, virus-scanned, with every metadata block removed, and a
 * PNG that is too large scaled down. A JPEG keeps a block that says only how it was held, so
 * that it is not stored on its side.
 */
export async function preparePhoto(
	input: Uint8Array,
	options: { scanner?: VirusScanner } = {}
): Promise<PhotoResult> {
	if (input.length === 0) return { ok: false, problem: 'empty' };
	if (input.length > photoLimits.maxBytes) return { ok: false, problem: 'too_large' };
	const kind = kindOf(input);
	if (kind === null) return { ok: false, problem: 'not_an_image' };

	const size = kind === 'jpg' ? readJpegSize(input) : readPngHeader(input);
	if (size === null) return { ok: false, problem: 'invalid_file' };
	if (size.width * size.height > photoLimits.maxPixels) {
		return { ok: false, problem: 'too_many_pixels' };
	}

	const orientation = kind === 'jpg' ? readJpegOrientation(input) : 1;
	const prepared = await prepareUpload(
		{ filename: `photo.${kind}`, bytes: input },
		{ maxBytes: photoLimits.maxBytes, scanner: options.scanner }
	);
	if (!prepared.ok) {
		return {
			ok: false,
			problem:
				prepared.problem === 'too_large' || prepared.problem === 'infected'
					? prepared.problem
					: 'invalid_file'
		};
	}

	let { bytes } = prepared.file;
	let { width, height } = size;
	let resized = false;
	if (kind === 'png' && Math.max(width, height) > photoLimits.maxEdge) {
		const smaller = downscalePng(bytes, photoLimits.maxEdge);
		if (smaller) {
			bytes = smaller.bytes;
			width = smaller.width;
			height = smaller.height;
			resized = true;
		}
	}
	if (kind === 'jpg') bytes = withOrientation(bytes, orientation);

	const sha256 = createHash('sha256').update(bytes).digest('hex');
	return {
		ok: true,
		photo: {
			bytes,
			mediaType: kind === 'jpg' ? 'image/jpeg' : 'image/png',
			extension: kind,
			sha256,
			width,
			height,
			resized
		}
	};
}
