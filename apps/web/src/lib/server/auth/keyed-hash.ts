import { createHmac, hkdfSync } from 'node:crypto';

/**
 * A keyed hash for values that must be comparable but not readable, such as an
 * IP address in the audit log. The key is derived from the secret of the app
 * and from `purpose`, so hashes made for one purpose say nothing about another,
 * and nothing can be recomputed without the secret.
 */
export function createKeyedHasher(secret: string, purpose: string): (value: string) => string {
	const key = Buffer.from(hkdfSync('sha256', secret, 'teach', `teach:${purpose}:v1`, 32));
	return (value) => createHmac('sha256', key).update(value).digest('hex');
}
