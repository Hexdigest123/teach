import { describe, expect, it } from 'vitest';
import { signUnsubscribeToken, verifyUnsubscribeToken } from './unsubscribe';

describe('unsubscribe token', () => {
	const secret = 'a-secret-of-the-test-0123456789abcdef';
	const userId = '3f1c9d2e-7a4b-4c1e-9b0a-5d6e7f8a9b0c';

	it('gives back the person it was made for', () => {
		const token = signUnsubscribeToken(secret, userId);
		expect(verifyUnsubscribeToken(secret, token)).toBe(userId);
	});

	it('refuses a token made with another secret, for another person, or changed', () => {
		const token = signUnsubscribeToken(secret, userId);
		expect(verifyUnsubscribeToken('another-secret-of-the-test-0123456789', token)).toBeNull();
		const other = '4f1c9d2e-7a4b-4c1e-9b0a-5d6e7f8a9b0c';
		expect(verifyUnsubscribeToken(secret, `${other}.${token.split('.')[1]}`)).toBeNull();
		const flipped = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
		expect(verifyUnsubscribeToken(secret, flipped)).toBeNull();
		expect(verifyUnsubscribeToken(secret, 'nonsense')).toBeNull();
		expect(verifyUnsubscribeToken(secret, `${userId}.`)).toBeNull();
		expect(verifyUnsubscribeToken(secret, `${userId}.abcd`)).toBeNull();
	});

	it('holds no address', () => {
		expect(signUnsubscribeToken(secret, userId)).not.toContain('@');
	});
});
