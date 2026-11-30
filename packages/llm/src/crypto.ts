import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { parseMasterKeyEntry } from '@teach/config';

export type KeyringErrorCode =
	'no_master_key' | 'unknown_key_version' | 'cannot_decrypt' | 'invalid_keyring';

/** A failure with the master key. Messages name the problem and never a key. */
export class KeyringError extends Error {
	readonly code: KeyringErrorCode;
	constructor(code: KeyringErrorCode) {
		super(
			{
				no_master_key: 'MASTER_KEY is not set',
				unknown_key_version: 'No master key of that version is configured',
				cannot_decrypt: 'The provider key cannot be decrypted with its master key',
				invalid_keyring: 'The master keys are invalid'
			}[code]
		);
		this.name = 'KeyringError';
		this.code = code;
	}
}

const FORMAT = 'v1';
const AAD = Buffer.from('teach/provider-key/v1');
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * The master keys by version. One of them is current and encrypts; the others are retired
 * and only decrypt, until `rotateProviderKeys` has re-encrypted every row.
 *
 * Envelope: `v1.` + base64url(iv ‖ ciphertext ‖ tag), AES-256-GCM with a fresh random IV
 * per encryption. The version of the key is stored next to the ciphertext, not inside it,
 * so a screen can show which rows still use a retired key.
 */
export class Keyring {
	readonly currentVersion: number;
	readonly #keys: ReadonlyMap<number, Buffer>;

	constructor(entries: readonly { version: number; key: Uint8Array }[], currentVersion: number) {
		const keys = new Map<number, Buffer>();
		for (const entry of entries) {
			if (entry.key.length !== 32 || keys.has(entry.version))
				throw new KeyringError('invalid_keyring');
			keys.set(entry.version, Buffer.from(entry.key));
		}
		if (!keys.has(currentVersion)) throw new KeyringError('invalid_keyring');
		// A rotation raises the version, so a retired key never outranks the current one.
		if ([...keys.keys()].some((version) => version > currentVersion)) {
			throw new KeyringError('invalid_keyring');
		}
		this.currentVersion = currentVersion;
		this.#keys = keys;
	}

	/** Reads MASTER_KEY and MASTER_KEY_RETIRED. Throws `no_master_key` when MASTER_KEY is unset. */
	static fromEnv(env: {
		MASTER_KEY?: string | undefined;
		MASTER_KEY_RETIRED?: string | undefined;
	}): Keyring {
		if (!env.MASTER_KEY) throw new KeyringError('no_master_key');
		try {
			const current = parseMasterKeyEntry(env.MASTER_KEY);
			const retired = (env.MASTER_KEY_RETIRED ?? '')
				.split(',')
				.map((entry) => entry.trim())
				.filter((entry) => entry !== '')
				.map(parseMasterKeyEntry);
			return new Keyring([current, ...retired], current.version);
		} catch (error) {
			if (error instanceof KeyringError) throw error;
			throw new KeyringError('invalid_keyring');
		}
	}

	versions(): number[] {
		return [...this.#keys.keys()].sort((a, b) => a - b);
	}

	/** Encrypts with the current key. */
	encrypt(plaintext: string): { ciphertext: string; keyVersion: number } {
		const key = this.#keys.get(this.currentVersion) as Buffer;
		const iv = randomBytes(IV_BYTES);
		const cipher = createCipheriv('aes-256-gcm', key, iv);
		cipher.setAAD(AAD);
		const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
		const envelope = Buffer.concat([iv, body, cipher.getAuthTag()]);
		return {
			ciphertext: `${FORMAT}.${envelope.toString('base64url')}`,
			keyVersion: this.currentVersion
		};
	}

	decrypt(ciphertext: string, keyVersion: number): string {
		const key = this.#keys.get(keyVersion);
		if (!key) throw new KeyringError('unknown_key_version');
		const [format, encoded] = ciphertext.split('.');
		if (format !== FORMAT || !encoded) throw new KeyringError('cannot_decrypt');
		const envelope = Buffer.from(encoded, 'base64url');
		if (envelope.length < IV_BYTES + TAG_BYTES) throw new KeyringError('cannot_decrypt');
		try {
			const decipher = createDecipheriv('aes-256-gcm', key, envelope.subarray(0, IV_BYTES));
			decipher.setAAD(AAD);
			decipher.setAuthTag(envelope.subarray(envelope.length - TAG_BYTES));
			const body = envelope.subarray(IV_BYTES, envelope.length - TAG_BYTES);
			return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
		} catch {
			throw new KeyringError('cannot_decrypt');
		}
	}

	/** Re-encrypts under the current key. Returns the input unchanged when it already is. */
	reencrypt(ciphertext: string, keyVersion: number): { ciphertext: string; keyVersion: number } {
		if (keyVersion === this.currentVersion) return { ciphertext, keyVersion };
		return this.encrypt(this.decrypt(ciphertext, keyVersion));
	}
}
