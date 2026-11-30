import { describe, expect, it } from 'vitest';
import { allowStyleElements, createStyleNonce, withStyleNonce } from './style-nonce.ts';

const policy =
	"default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'sha256-xyz'; style-src-attr 'unsafe-inline'";

describe('the nonce for style elements', () => {
	it('is new for every response and is base64', () => {
		const first = createStyleNonce();
		expect(first).toMatch(/^[A-Za-z0-9+/]{22}==$/);
		expect(createStyleNonce()).not.toBe(first);
	});

	it('is allowed for style elements next to what style-src allows, and nowhere else', () => {
		const allowed = allowStyleElements(policy, 'n1');
		const directives = Object.fromEntries(
			allowed.split(';').map((part) => {
				const [name, ...values] = part.trim().split(/\s+/);
				return [name, values];
			})
		);
		expect(directives['style-src-elem']).toEqual(["'self'", "'sha256-xyz'", "'nonce-n1'"]);
		expect(directives['style-src']).toEqual(["'self'", "'sha256-xyz'"]);
		expect(directives['style-src-attr']).toEqual(["'unsafe-inline'"]);
		expect(directives['script-src']).toEqual(["'self'", "'nonce-abc'"]);
	});

	it('is added to a style-src-elem that is there, once', () => {
		const allowed = allowStyleElements(`${policy}; style-src-elem 'self'`, 'n1');
		expect(allowed.match(/style-src-elem/g)).toHaveLength(1);
		expect(allowed).toContain("style-src-elem 'self' 'nonce-n1'");
	});

	it('leaves a policy without style-src as it is', () => {
		expect(allowStyleElements("default-src 'self'", 'n1')).toBe("default-src 'self'");
	});

	it('is not added where inline styles are allowed, which a nonce would switch off', () => {
		const development = "default-src 'self'; style-src 'self' 'unsafe-inline'";
		expect(allowStyleElements(development, 'n1')).toBe(development);
	});

	it('is put on a response with a policy, and on none without', () => {
		const withPolicy = new Response('x', { headers: { 'content-security-policy': policy } });
		expect(withStyleNonce(withPolicy, 'n1').headers.get('content-security-policy')).toContain(
			"'nonce-n1'"
		);
		const without = new Response('x');
		expect(withStyleNonce(without, 'n1').headers.has('content-security-policy')).toBe(false);
	});
});
