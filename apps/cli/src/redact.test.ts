import { describe, expect, it } from 'vitest';
import { createRedactor, secretsOf } from './redact';

describe('the secrets of an environment', () => {
	it('are the secret of the site, the mail password and the passwords of the connections', () => {
		expect(
			secretsOf({
				BETTER_AUTH_SECRET: 'the-secret-of-the-site-0123456789',
				SMTP_PASS: 'mail-password',
				DATABASE_URL: 'postgres://teach:database-pw@localhost:5432/teach',
				REDIS_URL: 'redis://:redis-pw@localhost:6379/0',
				ORIGIN: 'https://teach.example.org'
			}).sort()
		).toEqual(
			['the-secret-of-the-site-0123456789', 'mail-password', 'database-pw', 'redis-pw'].sort()
		);
	});

	it('include a password as it is written in a URL', () => {
		expect(secretsOf({ DATABASE_URL: 'postgres://teach:p%40ss%2Fword1@localhost/teach' })).toEqual(
			expect.arrayContaining(['p%40ss%2Fword1', 'p@ss/word1'])
		);
	});

	it('leave out what is not set, what is empty and what is too short to hide without garbling text', () => {
		expect(secretsOf({ BETTER_AUTH_SECRET: '', SMTP_PASS: 'short' })).toEqual([]);
		expect(secretsOf({ DATABASE_URL: 'postgres://teach:teach@localhost/teach' })).toEqual([]);
		expect(secretsOf({ DATABASE_URL: 'not a url' })).toEqual([]);
	});
});

describe('the redactor', () => {
	const redact = createRedactor(['hunter2-recognisable', 'hunter2-recognisable-and-longer']);

	it('replaces every occurrence of a secret, and the longest secret as a whole', () => {
		expect(redact('a hunter2-recognisable b hunter2-recognisable')).toBe('a [hidden] b [hidden]');
		expect(redact('x hunter2-recognisable-and-longer y')).toBe('x [hidden] y');
	});

	it('leaves text without a secret as it is', () => {
		expect(redact('nothing to hide here')).toBe('nothing to hide here');
		expect(createRedactor([])('anything')).toBe('anything');
	});
});
