import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// A software authenticator for tests: it makes the responses a browser would
// send for a passkey, so that registering and signing in can run through the
// real handler of Better Auth. It supports one thing, ES256 credentials with
// no attestation, and checks nothing: the server under test does that.

const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');

/** CBOR, only as much as an attestation object and a COSE key need. */
const cbor = {
	head(major: number, length: number): Buffer {
		if (length < 24) return Buffer.from([(major << 5) | length]);
		if (length < 256) return Buffer.from([(major << 5) | 24, length]);
		return Buffer.from([(major << 5) | 25, length >> 8, length & 255]);
	},
	int(value: number): Buffer {
		return value >= 0 ? cbor.head(0, value) : cbor.head(1, -1 - value);
	},
	bytes(value: Uint8Array): Buffer {
		return Buffer.concat([cbor.head(2, value.length), value]);
	},
	text(value: string): Buffer {
		const bytes = Buffer.from(value, 'utf8');
		return Buffer.concat([cbor.head(3, bytes.length), bytes]);
	},
	map(entries: [Buffer, Buffer][]): Buffer {
		return Buffer.concat([cbor.head(5, entries.length), ...entries.flat()]);
	}
};

const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

const userPresent = 0x01;
const userVerified = 0x04;
const attestedData = 0x40;

function counterBytes(value: number): Buffer {
	const bytes = Buffer.alloc(4);
	bytes.writeUInt32BE(value);
	return bytes;
}

/** What `generate-register-options` and `generate-authenticate-options` return that matters here. */
export interface ChallengeOptions {
	challenge: string;
	rp?: { id: string };
	rpId?: string;
}

export interface VirtualAuthenticator {
	/** The credential id the server sees. */
	readonly credentialId: string;
	/** A response to the options of a registration, as the browser would send it. */
	register(options: ChallengeOptions): unknown;
	/** A response to the options of a sign-in. */
	authenticate(options: ChallengeOptions): unknown;
}

export interface VirtualAuthenticatorOptions {
	/** Whether the person is verified at the device (a PIN or a fingerprint). Default: yes. */
	verifiesUser?: boolean;
	/** The credential id to present, as the `credentialId` of another authenticator, for a test of a clash. */
	credentialId?: string;
}

export function createVirtualAuthenticator(
	origin: string,
	settings: VirtualAuthenticatorOptions = {}
): VirtualAuthenticator {
	const verified = (settings.verifiesUser ?? true) ? userVerified : 0;
	const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
	const credentialId =
		settings.credentialId === undefined
			? randomBytes(32)
			: Buffer.from(settings.credentialId, 'base64url');
	let counter = 0;

	const jwk = publicKey.export({ format: 'jwk' });
	const coseKey = cbor.map([
		[cbor.int(1), cbor.int(2)],
		[cbor.int(3), cbor.int(-7)],
		[cbor.int(-1), cbor.int(1)],
		[cbor.int(-2), cbor.bytes(Buffer.from(jwk.x ?? '', 'base64url'))],
		[cbor.int(-3), cbor.bytes(Buffer.from(jwk.y ?? '', 'base64url'))]
	]);

	function clientData(type: string, challenge: string): Buffer {
		return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
	}

	function rpIdOf(options: ChallengeOptions): string {
		const id = options.rp?.id ?? options.rpId;
		if (id === undefined) throw new Error('The options name no relying party');
		return id;
	}

	return {
		credentialId: base64url(credentialId),

		register(options) {
			const authData = Buffer.concat([
				sha256(rpIdOf(options)),
				Buffer.from([userPresent | verified | attestedData]),
				counterBytes(0),
				Buffer.alloc(16), // the AAGUID of an authenticator that does not say which it is
				Buffer.from([credentialId.length >> 8, credentialId.length & 255]),
				credentialId,
				coseKey
			]);
			const attestationObject = cbor.map([
				[cbor.text('fmt'), cbor.text('none')],
				[cbor.text('attStmt'), cbor.map([])],
				[cbor.text('authData'), cbor.bytes(authData)]
			]);
			return {
				id: base64url(credentialId),
				rawId: base64url(credentialId),
				type: 'public-key',
				clientExtensionResults: {},
				response: {
					clientDataJSON: base64url(clientData('webauthn.create', options.challenge)),
					attestationObject: base64url(attestationObject),
					transports: ['internal']
				}
			};
		},

		authenticate(options) {
			counter += 1;
			const authData = Buffer.concat([
				sha256(rpIdOf(options)),
				Buffer.from([userPresent | verified]),
				counterBytes(counter)
			]);
			const clientDataJSON = clientData('webauthn.get', options.challenge);
			const signature = sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), {
				key: privateKey,
				dsaEncoding: 'der'
			});
			return {
				id: base64url(credentialId),
				rawId: base64url(credentialId),
				type: 'public-key',
				clientExtensionResults: {},
				response: {
					clientDataJSON: base64url(clientDataJSON),
					authenticatorData: base64url(authData),
					signature: base64url(signature)
				}
			};
		}
	};
}
