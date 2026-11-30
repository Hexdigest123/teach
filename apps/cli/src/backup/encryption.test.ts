import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { afterAll, describe, expect, it } from 'vitest';
import {
	BackupCryptoError,
	createDecrypt,
	createEncrypt,
	decryptFile,
	encryptFile
} from './encryption';

const directory = mkdtempSync(join(tmpdir(), 'teach-crypto-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));
const passphrase = 'a long enough passphrase';
const frame = 1_000;

async function encrypt(plain: Buffer, secret = passphrase): Promise<Buffer> {
	const parts: Buffer[] = [];
	await pipeline(Readable.from([plain]), createEncrypt(secret, frame), async function (source) {
		for await (const chunk of source) parts.push(chunk as Buffer);
	});
	return Buffer.concat(parts);
}

async function decrypt(sealed: Buffer, secret = passphrase): Promise<Buffer> {
	const parts: Buffer[] = [];
	await pipeline(Readable.from([sealed]), createDecrypt(secret), async function (source) {
		for await (const chunk of source) parts.push(chunk as Buffer);
	});
	return Buffer.concat(parts);
}

describe('backup encryption', () => {
	it.each([0, 1, frame - 1, frame, frame + 1, 5 * frame, 5 * frame + 7])(
		'round trips %i bytes',
		async (size) => {
			const plain = randomBytes(size);
			const sealed = await encrypt(plain);
			expect(sealed.length).toBeGreaterThan(size);
			expect((await decrypt(sealed)).equals(plain)).toBe(true);
		}
	);

	it('does not contain the plain text', async () => {
		const sealed = await encrypt(Buffer.from('the secret row '.repeat(200)));
		expect(sealed.includes('secret row')).toBe(false);
	});

	it('refuses a wrong passphrase', async () => {
		const sealed = await encrypt(randomBytes(3_000));
		await expect(decrypt(sealed, 'another long passphrase!')).rejects.toBeInstanceOf(
			BackupCryptoError
		);
	});

	it('refuses a file that was cut short, at a frame or inside one', async () => {
		const sealed = await encrypt(randomBytes(4 * frame));
		const oneFrame = 5 + frame + 16;
		await expect(decrypt(sealed.subarray(0, 24 + oneFrame))).rejects.toBeInstanceOf(
			BackupCryptoError
		);
		await expect(decrypt(sealed.subarray(0, sealed.length - 5))).rejects.toBeInstanceOf(
			BackupCryptoError
		);
	});

	it('refuses a changed byte and frames in another order', async () => {
		const sealed = await encrypt(randomBytes(4 * frame));
		const changed = Buffer.from(sealed);
		changed[100] = (changed[100] ?? 0) ^ 1;
		await expect(decrypt(changed)).rejects.toBeInstanceOf(BackupCryptoError);

		const oneFrame = 5 + frame + 16;
		const header = sealed.subarray(0, 24);
		const first = sealed.subarray(24, 24 + oneFrame);
		const second = sealed.subarray(24 + oneFrame, 24 + 2 * oneFrame);
		const rest = sealed.subarray(24 + 2 * oneFrame);
		await expect(decrypt(Buffer.concat([header, second, first, rest]))).rejects.toBeInstanceOf(
			BackupCryptoError
		);
	});

	it('refuses what is not a backup file', async () => {
		await expect(
			decrypt(Buffer.from('this is a plain text file, not a backup'))
		).rejects.toBeInstanceOf(BackupCryptoError);
	});

	it('encrypts files, with mode 0600', async () => {
		const plain = join(directory, 'plain');
		const sealed = join(directory, 'sealed');
		const back = join(directory, 'back');
		writeFileSync(plain, randomBytes(70_000));
		await encryptFile(plain, sealed, passphrase, 4_096);
		await decryptFile(sealed, back, passphrase);
		expect(readFileSync(back).equals(readFileSync(plain))).toBe(true);
		const { statSync } = await import('node:fs');
		expect(statSync(sealed).mode & 0o777).toBe(0o600);
	});
});
