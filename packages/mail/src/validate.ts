import { domainToASCII } from 'node:url';

export type MailErrorReason =
	'invalid-address' | 'invalid-header' | 'invalid-config' | 'invalid-data';

/** A message or configuration was refused before any connection was made. Never contains the offending value. */
export class MailError extends Error {
	readonly reason: MailErrorReason;

	constructor(reason: MailErrorReason, message: string) {
		super(message);
		this.name = 'MailError';
		this.reason = reason;
	}
}

/**
 * True for carriage return, line feed and every other control character, and for
 * the Unicode characters that some software treats as line breaks.
 */
export function hasControlCharacter(value: string): boolean {
	for (let index = 0; index < value.length; index++) {
		const code = value.charCodeAt(index);
		if (code <= 0x1f || code === 0x7f || code === 0x85 || code === 0x2028 || code === 0x2029) {
			return true;
		}
	}
	return false;
}

/** Throws unless the value is a single line that can safely become part of a header. */
export function assertHeaderValue(name: string, value: string): void {
	if (typeof value !== 'string' || hasControlCharacter(value)) {
		throw new MailError('invalid-header', `${name} must be one line without control characters`);
	}
}

const localPart = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Returns the address in the form to hand to the server, or throws. Accepts one
 * bare address only: no display name, no list, no comments, no quoted local
 * part. An internationalised domain is converted to ASCII; a local part with
 * non-ASCII characters is refused.
 */
export function parseAddress(name: string, value: string): string {
	const refuse = () => new MailError('invalid-address', `${name} is not a valid email address`);
	if (typeof value !== 'string') throw refuse();
	assertHeaderValue(name, value);

	const at = value.lastIndexOf('@');
	if (at < 1 || value.length > 254) throw refuse();
	const local = value.slice(0, at);
	const domain = domainToASCII(value.slice(at + 1));
	if (local.length > 64 || !localPart.test(local)) throw refuse();
	if (domain === '' || domain.length > 253) throw refuse();
	if (!domain.split('.').every((label) => domainLabel.test(label))) throw refuse();
	return `${local}@${domain}`;
}
