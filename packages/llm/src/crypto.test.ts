import { describe, expect, it } from 'vitest';
import { Keyring, KeyringError } from './crypto';

const entry = (version: number, fill: number) => ({ version, key: new Uint8Array(32).fill(fill) });
const envEntry = (version: number, fill: number) =>
	`${version}:${Buffer.alloc(32, fill).toString('base64')}`;

describe('Keyring', () => {
	const secret = 'sk-live-0123456789abcdefghijklmnop';

	it('round-trips a key and does not leave it readable in the ciphertext', () => {
		const ring = new Keyring([entry(1, 1)], 1);
		const { ciphertext, keyVersion } = ring.encrypt(secret);
		expect(keyVersion).toBe(1);
		expect(ciphertext).not.toContain(secret);
		expect(
			Buffer.from(ciphertext.split('.')[1] ?? '', 'base64url').toString('latin1')
		).not.toContain(secret);
		expect(ring.decrypt(ciphertext, 1)).toBe(secret);
	});

	it('uses a fresh IV for every encryption', () => {
		const ring = new Keyring([entry(1, 1)], 1);
		expect(ring.encrypt(secret).ciphertext).not.toBe(ring.encrypt(secret).ciphertext);
	});

	it('refuses a tampered, truncated or foreign ciphertext without saying why', () => {
		const ring = new Keyring([entry(1, 1)], 1);
		const { ciphertext } = ring.encrypt(secret);
		const bytes = Buffer.from(ciphertext.split('.')[1] ?? '', 'base64url');
		bytes[bytes.length - 20] = (bytes[bytes.length - 20] ?? 0) ^ 1;
		for (const bad of [
			`v1.${bytes.toString('base64url')}`,
			ciphertext.slice(0, 20),
			'v2.' + (ciphertext.split('.')[1] ?? ''),
			'plain text'
		]) {
			expect(() => ring.decrypt(bad, 1)).toThrow(KeyringError);
		}
		const other = new Keyring([entry(1, 9)], 1);
		expect(() => other.decrypt(ciphertext, 1)).toThrowError(/cannot be decrypted/);
	});

	it('names the missing version and nothing else', () => {
		const ring = new Keyring([entry(2, 2)], 2);
		expect(() => ring.decrypt('v1.AAAA', 1)).toThrowError(/No master key of that version/);
	});

	it('rotates: a retired key still decrypts, and re-encryption moves a row to the current key', () => {
		const old = new Keyring([entry(1, 1)], 1);
		const stored = old.encrypt(secret);

		const rotated = new Keyring([entry(2, 2), entry(1, 1)], 2);
		expect(rotated.versions()).toEqual([1, 2]);
		expect(rotated.decrypt(stored.ciphertext, stored.keyVersion)).toBe(secret);

		const moved = rotated.reencrypt(stored.ciphertext, stored.keyVersion);
		expect(moved.keyVersion).toBe(2);
		expect(moved.ciphertext).not.toBe(stored.ciphertext);
		expect(rotated.decrypt(moved.ciphertext, 2)).toBe(secret);
		// Without the retired key the old row is lost, the new one is not.
		const afterRetirement = new Keyring([entry(2, 2)], 2);
		expect(() => afterRetirement.decrypt(stored.ciphertext, 1)).toThrow(KeyringError);
		expect(afterRetirement.decrypt(moved.ciphertext, 2)).toBe(secret);
		// A row that is current stays as it is.
		expect(rotated.reencrypt(moved.ciphertext, 2)).toEqual(moved);
	});

	it('refuses a keyring whose current key is not the highest, or that repeats a version', () => {
		expect(() => new Keyring([entry(1, 1), entry(2, 2)], 1)).toThrow(KeyringError);
		expect(() => new Keyring([entry(1, 1), entry(1, 2)], 1)).toThrow(KeyringError);
		expect(() => new Keyring([entry(1, 1)], 2)).toThrow(KeyringError);
		expect(() => new Keyring([{ version: 1, key: new Uint8Array(16) }], 1)).toThrow(KeyringError);
	});

	it('reads MASTER_KEY and MASTER_KEY_RETIRED from the environment', () => {
		const ring = Keyring.fromEnv({
			MASTER_KEY: envEntry(3, 3),
			MASTER_KEY_RETIRED: `${envEntry(2, 2)}, ${envEntry(1, 1)}`
		});
		expect(ring.currentVersion).toBe(3);
		expect(ring.versions()).toEqual([1, 2, 3]);
		expect(() => Keyring.fromEnv({})).toThrowError(/MASTER_KEY is not set/);
		expect(() => Keyring.fromEnv({ MASTER_KEY: 'not-a-key' })).toThrow(KeyringError);
		expect(() =>
			Keyring.fromEnv({ MASTER_KEY: envEntry(1, 1), MASTER_KEY_RETIRED: envEntry(2, 2) })
		).toThrow(KeyringError);
	});
});
