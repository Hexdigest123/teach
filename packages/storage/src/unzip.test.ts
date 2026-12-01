import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { isArchiveClutter, readZip } from './unzip';
import { crc32, ZipBuilder, ZipError } from './zip';

const text = (value: string) => new TextEncoder().encode(value);
const roomy = { maxEntries: 100, maxTotalBytes: 10_000_000 };

interface RawEntry {
	name: string;
	data: Uint8Array;
	deflate?: boolean;
	flags?: number;
	/** What the headers say the inflated size is, when the test wants them to lie. */
	declared?: number;
	/** The name as bytes, for an archive that does not use UTF-8. */
	rawName?: Uint8Array;
}

/** An archive as other tools write it: deflated entries, flags and sizes as the test says. */
function archive(entries: RawEntry[]): Uint8Array {
	const parts: number[] = [];
	const central: number[] = [];
	const u16 = (target: number[], value: number) => target.push(value & 255, (value >>> 8) & 255);
	const u32 = (target: number[], value: number) => {
		u16(target, value & 0xffff);
		u16(target, value >>> 16);
	};
	for (const entry of entries) {
		const name = entry.rawName ?? text(entry.name);
		const packed = entry.deflate ? new Uint8Array(deflateRawSync(entry.data)) : entry.data;
		const offset = parts.length;
		const header = (target: number[], signature: number, centralHeader: boolean) => {
			u32(target, signature);
			if (centralHeader) u16(target, 20);
			u16(target, 20);
			u16(target, entry.flags ?? 0);
			u16(target, entry.deflate ? 8 : 0);
			u32(target, 0);
			u32(target, crc32(entry.data));
			u32(target, packed.length);
			u32(target, entry.declared ?? entry.data.length);
			u16(target, name.length);
			u16(target, 0);
			if (centralHeader) {
				u16(target, 0); // comment
				u16(target, 0); // disk
				u16(target, 0); // internal attributes
				u32(target, 0); // external attributes
				u32(target, offset);
			}
			target.push(...name);
		};
		header(parts, 0x04034b50, false);
		parts.push(...packed);
		header(central, 0x02014b50, true);
	}
	const start = parts.length;
	parts.push(...central);
	u32(parts, 0x06054b50);
	u32(parts, 0);
	u16(parts, entries.length);
	u16(parts, entries.length);
	u32(parts, central.length);
	u32(parts, start);
	u16(parts, 0);
	return Uint8Array.from(parts);
}

function members(bytes: Uint8Array) {
	const read = readZip(bytes, roomy);
	if (!read.ok) throw new Error(read.problem);
	return read.members;
}

describe('reading a zip archive', () => {
	it('reads stored and deflated files, skips folders and keeps the paths', () => {
		const code = text('import numpy as np\n'.repeat(200));
		const list = members(
			archive([
				{ name: 'exercise/', data: new Uint8Array() },
				{ name: 'exercise/run.py', data: code, deflate: true },
				{ name: 'README.md', data: text('# Readme\n') }
			])
		);
		expect(list.map((member) => [member.path, member.size])).toEqual([
			['exercise/run.py', code.length],
			['README.md', 9]
		]);
		expect(list[0]!.read()).toEqual(code);
		expect(new TextDecoder().decode(list[1]!.read())).toBe('# Readme\n');
	});

	it('reads what the archive of the app writes', () => {
		const zip = new ZipBuilder();
		zip.add('a/b.txt', text('hello'));
		const [member] = members(zip.finish());
		expect(member!.path).toBe('a/b.txt');
		expect(new TextDecoder().decode(member!.read())).toBe('hello');
	});

	it('gives names in normal form, from UTF-8 with or without the flag and from Latin-1', () => {
		const decomposed = 'Übung'.normalize('NFD');
		const list = members(
			archive([
				{ name: `${decomposed}/a.py`, data: text('x') },
				{ name: 'Lösung.py', data: text('y'), flags: 0x0800 },
				{
					name: '',
					rawName: Uint8Array.from([0x4c, 0xf6, 0x73, 0x2e, 0x70, 0x79]),
					data: text('z')
				}
			])
		);
		expect(list.map((member) => member.path)).toEqual(['Übung/a.py', 'Lösung.py', 'Lös.py']);
	});

	it('drops the parts of a name that would leave the archive', () => {
		const list = members(
			archive([
				{ name: '../../etc/passwd', data: text('x') },
				{ name: '/abs/./b.py', data: text('y') },
				{ name: 'win\\c.py', data: text('z') }
			])
		);
		expect(list.map((member) => member.path)).toEqual(['etc/passwd', 'abs/b.py', 'win/c.py']);
	});

	it('refuses an entry that inflates to more than it declares, or whose checksum is wrong', () => {
		const bomb = members(
			archive([{ name: 'bomb.txt', data: new Uint8Array(1_000_000), deflate: true, declared: 10 }])
		)[0]!;
		expect(bomb.size).toBe(10);
		expect(() => bomb.read()).toThrow(ZipError);

		const bytes = archive([{ name: 'a.txt', data: text('hello') }]);
		const first = 30 + 'a.txt'.length;
		bytes[first] = bytes[first]! ^ 1;
		expect(() => members(bytes)[0]!.read()).toThrow('invalid_entry');
	});

	it('relies on a runtime that stops inflating at the declared size, not after', () => {
		const packed = deflateRawSync(new Uint8Array(1_000_000));
		expect(() => inflateRawSync(packed, { maxOutputLength: 10 })).toThrow();
	});

	it('refuses an encrypted entry', () => {
		const [member] = members(archive([{ name: 'a.txt', data: text('x'), flags: 1 }]));
		expect(() => member!.read()).toThrow('encrypted');
	});

	it('refuses an archive with too many entries or too many bytes, before inflating anything', () => {
		const many = archive(
			Array.from({ length: 5 }, (_, i) => ({ name: `${i}.txt`, data: text('x') }))
		);
		expect(readZip(many, { maxEntries: 4, maxTotalBytes: 100 })).toEqual({
			ok: false,
			problem: 'too_large'
		});
		const big = archive([
			{ name: 'a.txt', data: new Uint8Array(60), deflate: true },
			{ name: 'b.txt', data: new Uint8Array(60), deflate: true }
		]);
		expect(readZip(big, { maxEntries: 4, maxTotalBytes: 100 })).toEqual({
			ok: false,
			problem: 'too_large'
		});
	});

	it('refuses bytes that are not an archive, or one that is cut short', () => {
		expect(readZip(text('PK\x03\x04 not really'), roomy)).toEqual({
			ok: false,
			problem: 'invalid_file'
		});
		const whole = archive([{ name: 'a.txt', data: text('hello') }]);
		expect(readZip(whole.subarray(0, whole.length - 30), roomy).ok).toBe(false);
	});
});

describe('the clutter of an archive', () => {
	it('is the metadata of macOS, hidden files, compiled Python and Windows caches', () => {
		for (const path of [
			'__MACOSX/._run.py',
			'exercise/.DS_Store',
			'._README.md',
			'solution/__pycache__/utility.cpython-39.pyc',
			'a/b.pyc',
			'Thumbs.db',
			'folder/desktop.ini'
		])
			expect(isArchiveClutter(path), path).toBe(true);
	});

	it('is not the material', () => {
		for (const path of [
			'exercise/run.py',
			'Übung/Aufgabenstellung_Clustering.pdf',
			'data/data.csv',
			'conda_environment.yml',
			'README.md'
		])
			expect(isArchiveClutter(path), path).toBe(false);
	});
});
