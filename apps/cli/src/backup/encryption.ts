import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { Transform, type TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Backups are encrypted before they leave the machine's backup directory, so the copy that
// goes off the server is useless to whoever finds it. AES-256-GCM in frames: a file of any size
// is processed in constant memory, every frame is authenticated, and the file as a whole is
// protected against truncation and reordering.
//
// File: MAGIC (8) | salt (16) | frame*
// Frame: last (1 byte, 0 or 1) | length (u32 big endian) | ciphertext (length bytes) | tag (16)
// The key is scrypt(passphrase, salt). The nonce of frame n is n as 12 bytes big endian, the
// additional data is the `last` byte, and the last frame of a file carries last = 1: a file
// that ends without one was cut short, and frames moved around do not decrypt.

const MAGIC = Buffer.from('TEACHBK1');
const SALT_BYTES = 16;
const TAG_BYTES = 16;
const FRAME_HEADER = 5;
export const defaultFrameBytes = 1 << 20;
const maxFrameBytes = 16 << 20;

export class BackupCryptoError extends Error {
	override name = 'BackupCryptoError';
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
	return scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 << 20 });
}

function nonce(index: number): Buffer {
	const value = Buffer.alloc(12);
	value.writeBigUInt64BE(BigInt(index), 4);
	return value;
}

class Encrypt extends Transform {
	readonly #key: Buffer;
	readonly #frameBytes: number;
	#pending: Buffer[] = [];
	#pendingBytes = 0;
	#index = 0;
	#headerWritten = false;
	readonly #salt: Buffer;

	constructor(passphrase: string, frameBytes: number) {
		super();
		this.#salt = randomBytes(SALT_BYTES);
		this.#key = deriveKey(passphrase, this.#salt);
		this.#frameBytes = frameBytes;
	}

	#header(): void {
		if (this.#headerWritten) return;
		this.#headerWritten = true;
		this.push(Buffer.concat([MAGIC, this.#salt]));
	}

	#frame(plain: Buffer, last: boolean): void {
		const cipher = createCipheriv('aes-256-gcm', this.#key, nonce(this.#index++));
		const flag = Buffer.from([last ? 1 : 0]);
		cipher.setAAD(flag);
		const body = Buffer.concat([cipher.update(plain), cipher.final()]);
		const length = Buffer.alloc(4);
		length.writeUInt32BE(body.length);
		this.push(Buffer.concat([flag, length, body, cipher.getAuthTag()]));
	}

	override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
		this.#header();
		this.#pending.push(chunk);
		this.#pendingBytes += chunk.length;
		// A full frame is kept back until there is more, because the last frame is marked.
		while (this.#pendingBytes > this.#frameBytes) {
			const all = Buffer.concat(this.#pending);
			this.#frame(all.subarray(0, this.#frameBytes), false);
			const rest = all.subarray(this.#frameBytes);
			this.#pending = [rest];
			this.#pendingBytes = rest.length;
		}
		done();
	}

	override _flush(done: TransformCallback): void {
		this.#header();
		this.#frame(Buffer.concat(this.#pending), true);
		done();
	}
}

class Decrypt extends Transform {
	readonly #passphrase: string;
	#buffer: Buffer = Buffer.alloc(0);
	#key: Buffer | undefined;
	#index = 0;
	#finished = false;

	constructor(passphrase: string) {
		super();
		this.#passphrase = passphrase;
	}

	override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
		try {
			this.#buffer = Buffer.concat([this.#buffer, chunk]);
			this.#drain();
			done();
		} catch (error) {
			done(error as Error);
		}
	}

	#drain(): void {
		if (this.#key === undefined) {
			if (this.#buffer.length < MAGIC.length + SALT_BYTES) return;
			if (!this.#buffer.subarray(0, MAGIC.length).equals(MAGIC)) {
				throw new BackupCryptoError('not a teach backup file');
			}
			const salt = this.#buffer.subarray(MAGIC.length, MAGIC.length + SALT_BYTES);
			this.#key = deriveKey(this.#passphrase, salt);
			this.#buffer = this.#buffer.subarray(MAGIC.length + SALT_BYTES);
		}
		for (;;) {
			if (this.#finished) {
				if (this.#buffer.length > 0) throw new BackupCryptoError('data after the last frame');
				return;
			}
			if (this.#buffer.length < FRAME_HEADER) return;
			const length = this.#buffer.readUInt32BE(1);
			if (length > maxFrameBytes) throw new BackupCryptoError('a frame is too large');
			const total = FRAME_HEADER + length + TAG_BYTES;
			if (this.#buffer.length < total) return;
			const flag = this.#buffer.subarray(0, 1);
			const body = this.#buffer.subarray(FRAME_HEADER, FRAME_HEADER + length);
			const tag = this.#buffer.subarray(FRAME_HEADER + length, total);
			try {
				const decipher = createDecipheriv('aes-256-gcm', this.#key, nonce(this.#index++));
				decipher.setAAD(flag);
				decipher.setAuthTag(tag);
				this.push(Buffer.concat([decipher.update(body), decipher.final()]));
			} catch {
				throw new BackupCryptoError('wrong passphrase, or the file is damaged');
			}
			this.#finished = flag[0] === 1;
			this.#buffer = this.#buffer.subarray(total);
		}
	}

	override _flush(done: TransformCallback): void {
		if (!this.#finished) {
			done(new BackupCryptoError('the file is cut short or is not a teach backup file'));
			return;
		}
		done();
	}
}

/** Streams that encrypt and decrypt; exported for the tests and for piping. */
export const createEncrypt = (passphrase: string, frameBytes = defaultFrameBytes): Transform =>
	new Encrypt(passphrase, frameBytes);
export const createDecrypt = (passphrase: string): Transform => new Decrypt(passphrase);

/** Encrypts a file into another, which gets mode 0600. */
export async function encryptFile(
	from: string,
	to: string,
	passphrase: string,
	frameBytes = defaultFrameBytes
): Promise<void> {
	await pipeline(
		createReadStream(from),
		createEncrypt(passphrase, frameBytes),
		createWriteStream(to, { mode: 0o600 })
	);
}

/** Decrypts a file into another, which gets mode 0600. Throws a BackupCryptoError when it cannot. */
export async function decryptFile(from: string, to: string, passphrase: string): Promise<void> {
	await pipeline(
		createReadStream(from),
		createDecrypt(passphrase),
		createWriteStream(to, { mode: 0o600 })
	);
}
