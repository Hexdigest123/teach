import { describe, expect, it } from 'vitest';
import { detailLines, hidden, maskDetail } from './audit-detail.ts';

describe('maskDetail', () => {
	it.each([
		'token',
		'invitation_token',
		'accessToken',
		'secret',
		'client_secret',
		'code',
		'otp_code',
		'hash',
		'token_hash',
		'ipHash',
		'password',
		'api_key',
		'apiKey',
		'private_key',
		'OTP',
		'signature'
	])('hides what stands under the key %s', (key) => {
		const masked = maskDetail({ [key]: 'a short value', role: 'member' }) as Record<
			string,
			unknown
		>;
		expect(masked[key]).toBe(hidden);
		expect(masked.role).toBe('member');
	});

	it('hides a value under such a key whatever its type', () => {
		expect(
			maskDetail({ token: 123456, secret: { inner: 'x' }, code: ['1', '2'], hash: null })
		).toEqual({ token: hidden, secret: hidden, code: hidden, hash: hidden });
	});

	it('hides such keys at any depth, and inside arrays', () => {
		expect(
			maskDetail({ a: { b: { c: { token: 'x' } } }, list: [{ secret: 'y' }, { fine: 'z' }] })
		).toEqual({ a: { b: { c: { token: hidden } } }, list: [{ secret: hidden }, { fine: 'z' }] });
	});

	it('hides a value that looks like a token or a hash under an innocent key', () => {
		const token = 'k3QpZ0vXy9mW2rT8uB5nA1cD4eF7gH6jL-sN_oIxMwE';
		const sha256 = 'a'.repeat(64);
		const base64 = 'SGVsbG8gd29ybGQsIHRoaXMgaXMgYSBzZWNyZXQ=';
		expect(maskDetail({ note: token, other: sha256, more: base64, list: [token] })).toEqual({
			note: hidden,
			other: hidden,
			more: hidden,
			list: [hidden]
		});
	});

	it('keeps what is not secret: identifiers, dates, words, addresses, numbers', () => {
		const detail = {
			user_id: '019a0000-0000-7000-8000-000000000000',
			expires_at: '2026-12-07T01:14:00.000Z',
			role: 'admin',
			scope: 'all_other',
			reason: 'superseded',
			device_type: 'singleDevice',
			address: 'a.rather.long.address.indeed@example.org',
			sentence: 'this is a longer sentence with several words in it',
			count: 3,
			flag: false,
			nothing: null
		};
		expect(maskDetail(detail)).toEqual(detail);
	});

	it('cuts long text, long lists, wide objects and deep nesting', () => {
		const long = `${'word '.repeat(100)}`;
		const masked = maskDetail({
			long,
			list: Array.from({ length: 50 }, (_, index) => index),
			deep: { a: { b: { c: { d: 'deep' } } } }
		}) as { long: string; list: unknown[]; deep: unknown };
		expect(masked.long.length).toBeLessThanOrEqual(301);
		expect(masked.long.endsWith('…')).toBe(true);
		expect(masked.list).toHaveLength(20);
		expect(JSON.stringify(masked.deep)).not.toContain('deep"');
	});

	it('returns plain data for values JSON cannot hold', () => {
		expect(maskDetail({ big: 10n, nothing: undefined, run: () => 1 })).toEqual({
			big: '…',
			nothing: '…',
			run: '…'
		});
	});

	it('does not change what it was given', () => {
		const detail = { token: 'abc', nested: { secret: 'def' } };
		maskDetail(detail);
		expect(detail).toEqual({ token: 'abc', nested: { secret: 'def' } });
	});
});

describe('detailLines', () => {
	it('lists the keys but the version, with the values as text', () => {
		expect(
			detailLines({ schema_version: 1, role: 'member', expires_at: '2026-12-07T01:14:00.000Z' })
		).toEqual([
			{ key: 'role', value: 'member' },
			{ key: 'expires_at', value: '2026-12-07T01:14:00.000Z' }
		]);
	});

	it('writes numbers, booleans and nested values as JSON', () => {
		expect(detailLines({ schema_version: 1, count: 3, flag: true, nested: { a: [1, 2] } })).toEqual(
			[
				{ key: 'count', value: '3' },
				{ key: 'flag', value: 'true' },
				{ key: 'nested', value: '{"a":[1,2]}' }
			]
		);
	});

	it('never shows a hash, a token, a secret or a code, even if one were present', () => {
		const lines = detailLines({
			schema_version: 1,
			token: 'tok-123',
			invitation_token: 'k3QpZ0vXy9mW2rT8uB5nA1cD4eF7gH6jL-sN_oIxMwE',
			secret: 's3cr3t',
			code: '123456',
			hash: 'a'.repeat(64),
			ip_hash: 'b'.repeat(64),
			note: 'c'.repeat(43),
			nested: { token_hash: 'd'.repeat(64), keep: 'visible' }
		});
		const text = JSON.stringify(lines);
		for (const secret of [
			'tok-123',
			'k3QpZ0vX',
			's3cr3t',
			'123456',
			'aaaaaaaa',
			'bbbbbbbb',
			'cccccccc',
			'dddddddd'
		]) {
			expect(text).not.toContain(secret);
		}
		expect(text).toContain('visible');
		expect(lines.filter((line) => line.value === hidden)).toHaveLength(7);
	});

	it('shortens a key that is very long', () => {
		const [line] = detailLines({ schema_version: 1, [`k${'x'.repeat(100)}`]: 'v' });
		expect(line?.key.length).toBeLessThanOrEqual(61);
	});
});
