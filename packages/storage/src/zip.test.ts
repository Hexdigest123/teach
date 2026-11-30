import { describe, expect, it } from 'vitest';
import { crc32, ZipBuilder, ZipError } from './zip';

const text = (value: string) => new TextEncoder().encode(value);

/** Reads the archive back through its central directory, as an extraction tool does. */
function read(archive: Uint8Array): Map<string, { bytes: Uint8Array; crcOk: boolean }> {
	const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
	const end = archive.length - 22;
	expect(view.getUint32(end, true)).toBe(0x06054b50);
	const count = view.getUint16(end + 10, true);
	let at = view.getUint32(end + 16, true);
	const files = new Map<string, { bytes: Uint8Array; crcOk: boolean }>();
	for (let index = 0; index < count; index++) {
		expect(view.getUint32(at, true)).toBe(0x02014b50);
		const crc = view.getUint32(at + 16, true);
		const size = view.getUint32(at + 24, true);
		const nameLength = view.getUint16(at + 28, true);
		const offset = view.getUint32(at + 42, true);
		const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
		expect(view.getUint32(offset, true)).toBe(0x04034b50);
		const dataAt =
			offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
		const bytes = archive.subarray(dataAt, dataAt + size);
		files.set(name, { bytes, crcOk: crc32(bytes) === crc });
		at += 46 + nameLength;
	}
	return files;
}

describe('crc32', () => {
	it('matches the known check value', () => {
		expect(crc32(text('123456789'))).toBe(0xcbf43926);
		expect(crc32(new Uint8Array())).toBe(0);
	});
});

describe('a zip archive', () => {
	it('holds every file with its bytes and a checksum that agrees, names in UTF-8 included', () => {
		const zip = new ZipBuilder(new Date('2026-12-01T10:00:00Z'));
		const bytes = Uint8Array.from({ length: 1000 }, (_, index) => index % 251);
		zip.add('manifest.json', text('{"a":1}'));
		zip.add('files/uploads/Übung-Blatt 1.pdf', bytes);
		zip.add('empty.txt', new Uint8Array());
		const files = read(zip.finish());
		expect([...files.keys()]).toEqual([
			'manifest.json',
			'files/uploads/Übung-Blatt 1.pdf',
			'empty.txt'
		]);
		expect(files.get('files/uploads/Übung-Blatt 1.pdf')!.bytes).toEqual(bytes);
		expect(new TextDecoder().decode(files.get('manifest.json')!.bytes)).toBe('{"a":1}');
		for (const file of files.values()) expect(file.crcOk).toBe(true);
	});

	it('refuses names that leave the folder, repeat, or are empty', () => {
		const zip = new ZipBuilder();
		for (const name of ['', '/etc/passwd', '../x', 'a/../../x', 'a//b', 'a\\b', 'a\0b']) {
			expect(() => zip.add(name, text('x')), name).toThrow(ZipError);
		}
		zip.add('a', text('x'));
		expect(() => zip.add('a', text('y'))).toThrow('duplicate_name');
	});

	it('is empty and valid without files', () => {
		expect(read(new ZipBuilder().finish()).size).toBe(0);
	});
});
