import type { BetterAuthOptions } from 'better-auth';
import { getIP } from 'better-auth/api';

/**
 * Better Auth reads the address of the client from this header and from no
 * other. Any client can send X-Forwarded-For, so nothing a client sends is
 * trusted: the server writes this header from the connection (`withClientIp`)
 * and drops what came with the request.
 */
export const clientIpHeader = 'x-teach-client-ip';

/** What Better Auth is told about addresses: where to read them from. */
export const ipAddressSettings = {
	ipAddressHeaders: [clientIpHeader]
} satisfies NonNullable<NonNullable<BetterAuthOptions['advanced']>['ipAddress']>;

/** The request with `address` as the one client address it carries. */
export function withClientIp(request: Request, address: string | undefined): Request {
	const headers = new Headers(request.headers);
	headers.delete(clientIpHeader);
	if (address !== undefined) headers.set(clientIpHeader, address);
	return new Request(request, { headers });
}

/**
 * The address as Better Auth keys its limits: an IPv4 address as it is, an
 * IPv6 address reduced to its /64 network. Null when the server did not say.
 */
export function clientIp(headers: Headers): string | null {
	return getIP(headers, { advanced: { ipAddress: ipAddressSettings } });
}
