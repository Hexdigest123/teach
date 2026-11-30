/**
 * Brings a photo down before it is sent: a phone's picture is several megabytes and a page of
 * handwriting needs a few thousand pixels at most. The browser draws it into a canvas and
 * writes a new JPEG, which turns the picture upright by its orientation and leaves no position,
 * time or device behind. When anything goes wrong the file is sent as it is; the server
 * removes the metadata again and refuses what it cannot read.
 */

/** The longest edge that is sent, and the quality of the new JPEG. */
export const maxEdge = 2000;
const quality = 0.85;
/** A file smaller than this, and not larger in pixels than `maxEdge`, is not touched. */
const smallBytes = 400 * 1024;

export function fitInto(width: number, height: number, edge = maxEdge) {
	const scale = Math.min(1, edge / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale))
	};
}

export async function prepareForUpload(file: File): Promise<File> {
	if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type) && file.type !== '') return file;
	try {
		const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
		const target = fitInto(bitmap.width, bitmap.height);
		const untouched =
			file.type === 'image/jpeg' &&
			file.size < smallBytes &&
			target.width === bitmap.width &&
			target.height === bitmap.height;
		if (untouched) {
			bitmap.close();
			return file;
		}
		const canvas = document.createElement('canvas');
		canvas.width = target.width;
		canvas.height = target.height;
		const context = canvas.getContext('2d');
		if (!context) {
			bitmap.close();
			return file;
		}
		// Paper is white; a transparent PNG would turn black as a JPEG.
		context.fillStyle = '#fff';
		context.fillRect(0, 0, canvas.width, canvas.height);
		context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
		bitmap.close();
		const blob = await new Promise<Blob | null>((resolve) =>
			canvas.toBlob(resolve, 'image/jpeg', quality)
		);
		if (!blob) return file;
		// A file that is no larger than the server takes stays as it is when the new one is not smaller.
		if (blob.size >= file.size && file.size <= 12 * 1024 * 1024) return file;
		return new File([blob], 'page.jpg', { type: 'image/jpeg' });
	} catch {
		return file;
	}
}
