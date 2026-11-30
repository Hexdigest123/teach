import { createHash } from 'node:crypto';

/**
 * JSON with the keys of every object in order and no undefined, so that two inputs that mean
 * the same thing give the same text whatever order their keys were written in.
 */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== 'object') {
		const text = JSON.stringify(value);
		if (text === undefined) throw new TypeError('a job input holds only JSON values');
		return text;
	}
	if (Array.isArray(value)) {
		return `[${value.map((item) => canonicalJson(item === undefined ? null : item)).join(',')}]`;
	}
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, item]) => item !== undefined)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`);
	return `{${entries.join(',')}}`;
}

/** The hash that, with the kind and the entity, makes work idempotent: SHA-256 of the canonical input. */
export function inputHash(input: unknown): string {
	return createHash('sha256').update(canonicalJson(input)).digest('hex');
}
