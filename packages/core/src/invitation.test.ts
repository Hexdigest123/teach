import { describe, expect, it } from 'vitest';
import {
	INVITATION_VALID_DAYS,
	invitationExpiresAt,
	invitationStatus,
	isEmailAddress,
	normaliseEmail
} from './invitation';

const now = new Date('2026-03-01T12:00:00Z');

describe('normaliseEmail', () => {
	it('trims and lowercases', () => {
		expect(normaliseEmail('  Ada.Lovelace@Example.ORG ')).toBe('ada.lovelace@example.org');
	});
});

describe('isEmailAddress', () => {
	it.each(['ada@example.org', 'a.b+c@mail.example.co.uk'])('accepts %s', (email) => {
		expect(isEmailAddress(email)).toBe(true);
	});

	it.each([
		'',
		'ada',
		'ada@',
		'@example.org',
		'ada@localhost',
		'ada@example.',
		'ada@.org',
		'ada lovelace@example.org',
		'ada@example.org\n',
		'a@b@example.org',
		`${'a'.repeat(250)}@example.org`
	])('refuses %j', (email) => {
		expect(isEmailAddress(email)).toBe(false);
	});
});

describe('invitationExpiresAt', () => {
	it('is seven days after the given time', () => {
		expect(INVITATION_VALID_DAYS).toBe(7);
		expect(invitationExpiresAt(now).toISOString()).toBe('2026-03-08T12:00:00.000Z');
	});

	it('leaves its argument alone', () => {
		const before = now.getTime();
		invitationExpiresAt(now);
		expect(now.getTime()).toBe(before);
	});
});

describe('invitationStatus', () => {
	const open = { expiresAt: invitationExpiresAt(now), acceptedAt: null, revokedAt: null };

	it('is pending until the expiry instant', () => {
		expect(invitationStatus(open, now)).toBe('pending');
		expect(invitationStatus(open, new Date(open.expiresAt.getTime() - 1))).toBe('pending');
	});

	it('is expired from the expiry instant on', () => {
		expect(invitationStatus(open, open.expiresAt)).toBe('expired');
		expect(invitationStatus(open, new Date(open.expiresAt.getTime() + 1))).toBe('expired');
	});

	it('reports what happened to an invitation that also ran out', () => {
		const later = new Date(open.expiresAt.getTime() + 1);
		expect(invitationStatus({ ...open, acceptedAt: now }, later)).toBe('accepted');
		expect(invitationStatus({ ...open, revokedAt: now }, later)).toBe('revoked');
	});
});
