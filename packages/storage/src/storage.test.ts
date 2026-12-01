import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageError } from './driver';
import { createFilesystemDriver } from './filesystem';
import { keySegments, sourceKey } from './keys';
import { acceptedExtensions, sniffFile } from './sniff';
import { stripJpeg, stripPng } from './strip';
import { cleanFilename, prepareUpload } from './upload';
import type { VirusScanner } from './scan';

const text = (value: string) => new TextEncoder().encode(value);
const bytesOf = (...values: number[]) => Uint8Array.from(values);

const pdf = (extra = '') => text(`%PDF-1.7\n${extra}%%EOF`);

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		return error instanceof StorageError ? error.code : 'other';
	}
	return undefined;
}

describe('storage keys', () => {
	it('accept the keys of source files', () => {
		const course = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
		const hash = 'ab'.repeat(32);
		expect(keySegments(sourceKey(course, hash, 'pdf'))).toHaveLength(5);
	});

	it.each([
		'',
		'.',
		'..',
		'../secret',
		'a/../../b',
		'/etc/passwd',
		'a//b',
		'a/./b',
		'a\\b',
		'a/b/',
		'.hidden',
		'a/.env',
		'a\0b',
		'a/b\nc',
		'a/%2e%2e/b',
		'a/..b',
		'x'.repeat(600)
	])('refuse %j', (key) => {
		expect(() => keySegments(key)).toThrow(StorageError);
	});

	it('refuse a source key built from something that is not an id, a hash or an extension', () => {
		const hash = 'ab'.repeat(32);
		expect(() => sourceKey('../x', hash, 'pdf')).toThrow(StorageError);
		expect(() => sourceKey('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', 'zz', 'pdf')).toThrow();
		expect(() => sourceKey('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b', hash, '../pdf')).toThrow();
	});
});

describe('the filesystem driver', () => {
	let base: string;
	let root: string;

	beforeEach(async () => {
		base = await mkdtemp(join(tmpdir(), 'teach-storage-'));
		root = join(base, 'root');
	});
	afterEach(async () => {
		await rm(base, { recursive: true, force: true });
	});

	it('writes, reads, sizes and deletes a file', async () => {
		const driver = createFilesystemDriver(root);
		await driver.put('courses/a/file.txt', text('hello'));
		expect(new TextDecoder().decode(await driver.read('courses/a/file.txt'))).toBe('hello');
		expect(await driver.size('courses/a/file.txt')).toBe(5);
		const { stream, size } = await driver.open('courses/a/file.txt');
		expect(size).toBe(5);
		expect(await new Response(stream).text()).toBe('hello');
		await driver.delete('courses/a/file.txt');
		expect(await driver.size('courses/a/file.txt')).toBeNull();
		await driver.delete('courses/a/file.txt');
		expect(await codeOf(driver.read('courses/a/file.txt'))).toBe('not_found');
	});

	it('replaces a file without leaving temporary files', async () => {
		const driver = createFilesystemDriver(root);
		await driver.put('a/f.txt', text('one'));
		await driver.put('a/f.txt', text('two'));
		expect(new TextDecoder().decode(await driver.read('a/f.txt'))).toBe('two');
		expect(await readdir(join(root, 'a'))).toEqual(['f.txt']);
	});

	it('refuses a key that leaves the root, for every operation', async () => {
		const driver = createFilesystemDriver(root);
		for (const key of ['../escape.txt', 'a/../../escape.txt', '/abs.txt']) {
			expect(await codeOf(driver.put(key, text('x')))).toBe('invalid_key');
			expect(await codeOf(driver.read(key))).toBe('invalid_key');
			expect(await codeOf(driver.open(key))).toBe('invalid_key');
			expect(await codeOf(driver.size(key))).toBe('invalid_key');
			expect(await codeOf(driver.delete(key))).toBe('invalid_key');
		}
		expect(await readdir(base)).toEqual(['root']);
	});

	it('does not follow a link that leads out of the root', async () => {
		const outside = join(base, 'outside');
		await mkdir(outside);
		const driver = createFilesystemDriver(root);
		await driver.put('a/seed.txt', text('seed'));
		await symlink(outside, join(root, 'link'));
		expect(await codeOf(driver.put('link/f.txt', text('x')))).toBe('invalid_key');
		expect(await readdir(outside)).toEqual([]);
		await writeFile(join(outside, 'secret.txt'), 'secret');
		expect(await codeOf(driver.read('link/secret.txt'))).toBe('invalid_key');
		await symlink(join(outside, 'secret.txt'), join(root, 'a', 'leak.txt'));
		expect(await codeOf(driver.read('a/leak.txt'))).toBe('invalid_key');
	});
});

describe('sniffing by magic bytes', () => {
	it('accepts each type when bytes and name agree', () => {
		const png = bytesOf(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0);
		const jpg = bytesOf(0xff, 0xd8, 0xff, 0xe0, 0, 0);
		const zip = bytesOf(0x50, 0x4b, 3, 4, 0);
		const notebook = text('{"cells": [], "nbformat": 4}');
		const cases: [string, Uint8Array, string][] = [
			['a.pdf', pdf(), 'pdf'],
			['a.PNG', png, 'png'],
			['a.jpeg', jpg, 'jpg'],
			['a.jpg', jpg, 'jpg'],
			['a.zip', zip, 'zip'],
			['a.tex', text('\\documentclass{article}'), 'tex'],
			['a.md', text('# Heading\nÜbung'), 'md'],
			['a.py', text('print(1)'), 'py'],
			['a.ipynb', notebook, 'ipynb'],
			['README.txt', text('Erst conda installieren.'), 'txt'],
			['data.csv', text('x,y\n1,2\n'), 'csv'],
			['conda_environment.yml', text('name: ml\ndependencies:\n  - numpy\n'), 'yml'],
			['config.yaml', text('a: 1'), 'yml'],
			['components.json', text('[{"name": "numpy"}]'), 'json']
		];
		for (const [name, bytes, extension] of cases) {
			const result = sniffFile(name, bytes);
			expect(result.ok && result.type.extension, name).toBe(extension);
		}
	});

	it('refuses a name that disagrees with the bytes', () => {
		expect(sniffFile('a.png', pdf())).toEqual({ ok: false, problem: 'type_mismatch' });
		expect(sniffFile('a.pdf', text('plain text'))).toEqual({ ok: false, problem: 'type_mismatch' });
		expect(sniffFile('a.md', pdf())).toEqual({ ok: false, problem: 'type_mismatch' });
		expect(sniffFile('a.py', bytesOf(0x50, 0x4b, 3, 4))).toEqual({
			ok: false,
			problem: 'type_mismatch'
		});
	});

	it('refuses other types, empty files, binary text and a notebook that is not one', () => {
		expect(sniffFile('a.exe', bytesOf(0x4d, 0x5a, 0x90))).toEqual({
			ok: false,
			problem: 'unsupported_type'
		});
		expect(sniffFile('a.html', text('<script>'))).toEqual({
			ok: false,
			problem: 'unsupported_type'
		});
		expect(sniffFile('noextension', text('x'))).toEqual({
			ok: false,
			problem: 'unsupported_type'
		});
		expect(sniffFile('a.pdf', new Uint8Array())).toEqual({ ok: false, problem: 'empty' });
		expect(sniffFile('a.py', bytesOf(0x70, 0, 0x71))).toEqual({
			ok: false,
			problem: 'type_mismatch'
		});
		expect(sniffFile('a.py', bytesOf(0xff, 0xfe, 0x41))).toEqual({
			ok: false,
			problem: 'type_mismatch'
		});
		expect(sniffFile('a.ipynb', text('{"nope": 1}'))).toEqual({
			ok: false,
			problem: 'invalid_file'
		});
		expect(sniffFile('a.ipynb', text('not json'))).toEqual({ ok: false, problem: 'invalid_file' });
		expect(sniffFile('a.json', text('{"cut": '))).toEqual({ ok: false, problem: 'invalid_file' });
		expect(sniffFile('a.csv', bytesOf(0x61, 0xe4, 0x3b))).toEqual({
			ok: false,
			problem: 'type_mismatch'
		});
	});

	it('lists the extensions for the file picker', () => {
		expect(acceptedExtensions).toEqual(
			expect.arrayContaining([
				'.pdf',
				'.png',
				'.jpg',
				'.jpeg',
				'.tex',
				'.md',
				'.ipynb',
				'.py',
				'.zip',
				'.txt',
				'.csv',
				'.yml',
				'.yaml',
				'.json'
			])
		);
	});
});

function pngChunk(type: string, data: number[]): number[] {
	const length = data.length;
	return [
		(length >>> 24) & 255,
		(length >>> 16) & 255,
		(length >>> 8) & 255,
		length & 255,
		...[...type].map((c) => c.charCodeAt(0)),
		...data,
		0,
		0,
		0,
		0
	];
}

describe('metadata of images', () => {
	const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

	it('removes text, time and Exif chunks from a PNG and keeps the picture', () => {
		const source = Uint8Array.from([
			...signature,
			...pngChunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]),
			...pngChunk('tEXt', [...text('Author\0Someone')]),
			...pngChunk('eXIf', [1, 2, 3]),
			...pngChunk('tIME', [7, 232, 1, 1, 0, 0, 0]),
			...pngChunk('IDAT', [9, 9]),
			...pngChunk('IEND', [])
		]);
		const stripped = stripPng(source)!;
		const asText = new TextDecoder('latin1').decode(stripped);
		for (const gone of ['tEXt', 'eXIf', 'tIME', 'Someone']) expect(asText).not.toContain(gone);
		for (const kept of ['IHDR', 'IDAT', 'IEND']) expect(asText).toContain(kept);
	});

	it('removes Exif, IPTC and comments from a JPEG and keeps the rest', () => {
		const segment = (marker: number, data: number[]) => [
			0xff,
			marker,
			(data.length + 2) >> 8,
			(data.length + 2) & 255,
			...data
		];
		const source = Uint8Array.from([
			0xff,
			0xd8,
			...segment(0xe0, [...text('JFIF\0'), 1, 1]),
			...segment(0xe1, [...text('Exif\0\0GPS-DATA')]),
			...segment(0xed, [...text('Photoshop')]),
			...segment(0xfe, [...text('comment')]),
			...segment(0xdb, [1, 2, 3]),
			0xff,
			0xda,
			0,
			3,
			1,
			5,
			6,
			7,
			0xff,
			0xd9
		]);
		const stripped = stripJpeg(source)!;
		const asText = new TextDecoder('latin1').decode(stripped);
		for (const gone of ['Exif', 'GPS-DATA', 'Photoshop', 'comment'])
			expect(asText).not.toContain(gone);
		expect(asText).toContain('JFIF');
		expect([...stripped.subarray(-2)]).toEqual([0xff, 0xd9]);
	});

	it('refuses an image that is cut off', () => {
		expect(stripPng(Uint8Array.from([...signature, 0, 0, 0, 50]))).toBeNull();
		expect(stripJpeg(bytesOf(0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1))).toBeNull();
	});
});

describe('preparing an upload', () => {
	const limit = { maxBytes: 1000 };

	it('hashes the stored bytes and names the file by what is in it', async () => {
		const result = await prepareUpload({ filename: 'Skript.pdf', bytes: pdf() }, limit);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.file.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(result.file.type.mime).toBe('application/pdf');
		const again = await prepareUpload({ filename: 'Other name.pdf', bytes: pdf() }, limit);
		expect(again.ok && again.file.sha256).toBe(result.file.sha256);
	});

	it('refuses a file over the limit before it looks at the content', async () => {
		const big = await prepareUpload({ filename: 'a.pdf', bytes: pdf('x'.repeat(2000)) }, limit);
		expect(big).toEqual({ ok: false, problem: 'too_large' });
		const exact = await prepareUpload({ filename: 'a.md', bytes: text('x'.repeat(1000)) }, limit);
		expect(exact.ok).toBe(true);
	});

	it('refuses what the scanner flags and passes what it clears', async () => {
		const scanner: VirusScanner = {
			scan: ({ filename }) =>
				Promise.resolve(
					filename.startsWith('bad') ? { clean: false, reason: 'test' } : { clean: true }
				)
		};
		expect(
			await prepareUpload({ filename: 'bad.pdf', bytes: pdf() }, { ...limit, scanner })
		).toEqual({ ok: false, problem: 'infected' });
		expect(
			(await prepareUpload({ filename: 'good.pdf', bytes: pdf() }, { ...limit, scanner })).ok
		).toBe(true);
	});

	it('refuses a type that is not accepted', async () => {
		expect(await prepareUpload({ filename: 'a.exe', bytes: bytesOf(0x4d, 0x5a) }, limit)).toEqual({
			ok: false,
			problem: 'unsupported_type'
		});
	});
});

describe('file names', () => {
	it('keep only the last part, without control or direction characters', () => {
		expect(cleanFilename('../../etc/passwd')).toBe('passwd');
		expect(cleanFilename('C:\\Users\\x\\Blatt 1.pdf')).toBe('Blatt 1.pdf');
		expect(cleanFilename('a\u202Egnp.exe')).toBe('agnp.exe');
		expect(cleanFilename('line\nbreak.pdf')).toBe('linebreak.pdf');
		expect(cleanFilename('...')).toBe('file');
		expect(cleanFilename('')).toBe('file');
		expect(cleanFilename(`${'a'.repeat(300)}.pdf`)).toHaveLength(200);
		expect(cleanFilename(`${'a'.repeat(300)}.pdf`).endsWith('.pdf')).toBe(true);
	});
});
