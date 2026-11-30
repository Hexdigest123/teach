import { EnvError, type EnvIssue } from '@teach/config';

const loopback = /^(localhost|.*\.localhost|.*\.local|.*\.test|.*\.invalid|.*\.example)$/;

/**
 * What is wrong with ORIGIN for a server that real people sign in to, if anything. The
 * passkeys are bound to the domain of the origin when a person registers one, so an
 * address that cannot be the final one (plain http, localhost, an IP address, a name
 * without a dot) must never reach production: every passkey made on it would be lost.
 * The issue names the variable and never repeats its value.
 */
export function productionOriginIssue(origin: string): EnvIssue | undefined {
	const fail = (message: string): EnvIssue => ({ variable: 'ORIGIN', message });
	if (!URL.canParse(origin)) return fail('is not a URL');
	const url = new URL(origin);
	if (url.protocol !== 'https:') {
		return fail('must be https in production: passkeys need a secure origin');
	}
	const host = url.hostname.toLowerCase();
	// IPv6 literals come in brackets; an IPv4 address is four numbers.
	if (host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)) {
		return fail('must be a domain name in production, not an IP address: passkeys need one');
	}
	if (!host.includes('.') || loopback.test(host)) {
		return fail('must be the final public domain in production, not a local name');
	}
	return undefined;
}

/**
 * Throws an EnvError when this is a production server and ORIGIN could not be its final
 * address. A production server is one that runs with NODE_ENV=production, which the image
 * sets; a production build run on a development machine for a test does not.
 */
export function assertProductionOrigin(
	origin: string,
	env: Record<string, string | undefined> = process.env
): void {
	if (env.NODE_ENV !== 'production') return;
	const issue = productionOriginIssue(origin);
	if (issue !== undefined) throw new EnvError([issue]);
}
