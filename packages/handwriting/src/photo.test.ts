import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readJpegOrientation, readJpegSize } from './jpeg';
import { photoLimits, preparePhoto } from './photo';
import { downscalePng, readPngHeader } from './png';
import { contains, decodeUnfiltered, makePng, pngChunk, withPhoneExif } from './testing';

const fixture = (name: string) =>
	new Uint8Array(
		readFileSync(new URL(`../../../tests/fixtures/handwriting/${name}`, import.meta.url))
	);

describe('preparePhoto', () => {
	it('removes position, time and device from a phone JPEG and keeps how it was held', async () => {
		const phone = withPhoneExif(fixture('base.jpg'), 6);
		expect(contains(phone, 'GPS-LATITUDE')).toBe(true);
		expect(readJpegOrientation(phone)).toBe(6);

		const result = await preparePhoto(phone);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const { bytes } = result.photo;
		for (const secret of ['GPS-LATITUDE', 'SECRET-PHONE-MAKE', '2026:11:30']) {
			expect(contains(bytes, secret)).toBe(false);
		}
		expect(readJpegOrientation(bytes)).toBe(6);
		expect(readJpegSize(bytes)).toEqual({ width: 96, height: 72 });
		expect(result.photo.mediaType).toBe('image/jpeg');
		expect(result.photo.sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	it('stores a picture that was not tilted without any Exif block', async () => {
		const result = await preparePhoto(withPhoneExif(fixture('base.jpg'), 1));
		expect(result.ok && contains(result.photo.bytes, 'Exif')).toBe(false);
	});

	it('removes the text chunks of a PNG', async () => {
		const png = makePng(8, 8, 3, (x, y) => x * 8 + y, {
			extra: [
				pngChunk('tEXt', new TextEncoder().encode('Location\0GPS-LATITUDE-48.137')),
				pngChunk('eXIf', new TextEncoder().encode('SECRET-PHONE-MAKE'))
			]
		});
		const result = await preparePhoto(png);
		expect(result.ok).toBe(true);
		if (result.ok) {
			expect(contains(result.photo.bytes, 'GPS-LATITUDE')).toBe(false);
			expect(contains(result.photo.bytes, 'SECRET-PHONE-MAKE')).toBe(false);
			expect(readPngHeader(result.photo.bytes)).toMatchObject({ width: 8, height: 8 });
		}
	});

	it('goes by the bytes and not by the name or anything the browser said', async () => {
		expect(await preparePhoto(new TextEncoder().encode('%PDF-1.7 not a picture'))).toEqual({
			ok: false,
			problem: 'not_an_image'
		});
		expect(await preparePhoto(new Uint8Array(0))).toEqual({ ok: false, problem: 'empty' });
	});

	it('refuses a file that is too large and a picture with too many pixels', async () => {
		const big = new Uint8Array(photoLimits.maxBytes + 1);
		big.set([0xff, 0xd8, 0xff]);
		expect(await preparePhoto(big)).toEqual({ ok: false, problem: 'too_large' });

		const header = makePng(1, 1, 3, () => 0);
		new DataView(header.buffer).setUint32(16, 20_000);
		new DataView(header.buffer).setUint32(20, 20_000);
		expect(await preparePhoto(header)).toEqual({ ok: false, problem: 'too_many_pixels' });
	});

	it('refuses a truncated picture and one the scanner flags', async () => {
		const jpeg = fixture('base.jpg');
		expect((await preparePhoto(jpeg.subarray(0, 20))).ok).toBe(false);
		const flagged = await preparePhoto(jpeg, {
			scanner: { scan: () => Promise.resolve({ clean: false, reason: 'test' }) }
		});
		expect(flagged).toEqual({ ok: false, problem: 'infected' });
	});

	it('brings a large PNG down to the longest edge that is kept', async () => {
		const png = makePng(2400, 1200, 3, (x, y, c) => (x + y + c) % 256);
		const result = await preparePhoto(png);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.photo.resized).toBe(true);
		expect(result.photo.width).toBe(photoLimits.maxEdge);
		expect(result.photo.height).toBe(1000);
		expect(readPngHeader(result.photo.bytes)).toMatchObject({ width: 2000, height: 1000 });
	});
});

describe('downscalePng', () => {
	const pixelOf = (x: number, y: number, c: number) => (x * 31 + y * 17 + c * 5) % 256;

	it('reads every row filter, so that nothing is lost on the way through', () => {
		for (const filter of [0, 1, 2, 3, 4]) {
			const png = makePng(9, 7, 4, pixelOf, { filter: () => filter });
			const same = downscalePng(png, 100);
			expect(same, `filter ${filter}`).not.toBeNull();
			const expected = Array.from({ length: 7 }, (_, y) =>
				Array.from({ length: 36 }, (_, i) => pixelOf(Math.floor(i / 4), y, i % 4))
			).flat();
			expect(decodeUnfiltered(same!.bytes).pixels, `filter ${filter}`).toEqual(expected);
		}
	});

	it('averages the pixels it merges', () => {
		// Blocks of 2 by 2: 0, 100, 200, 100 average to 100; a flat grey stays flat.
		const values = [
			[0, 100],
			[200, 100]
		];
		const png = makePng(2, 2, 1, (x, y) => values[y]![x]!);
		const one = downscalePng(png, 1)!;
		expect(decodeUnfiltered(one.bytes)).toEqual({ width: 1, height: 1, pixels: [100] });

		const halves = downscalePng(
			makePng(8, 4, 1, (x) => (x < 4 ? 0 : 255)),
			4
		)!;
		const decoded = decodeUnfiltered(halves.bytes);
		expect(decoded).toMatchObject({ width: 4, height: 2 });
		expect(decoded.pixels).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);

		const flat = decodeUnfiltered(
			downscalePng(
				makePng(6, 6, 3, () => 100),
				3
			)!.bytes
		);
		expect(flat.pixels.every((value) => value === 100)).toBe(true);
	});

	it('leaves alone what it does not read', () => {
		const sixteen = makePng(4, 4, 1, () => 0);
		sixteen[24] = 16;
		expect(downscalePng(sixteen, 2)).toBeNull();
		expect(downscalePng(Uint8Array.from([1, 2, 3]), 2)).toBeNull();
	});
});
