import { EnvError } from '@teach/config';
import { describe, expect, it } from 'vitest';
import { assertProductionOrigin, productionOriginIssue } from './production-origin.ts';

describe('productionOriginIssue', () => {
	it.each(['https://teach.example.org', 'https://learn.uni-example.de', 'https://a.b.example.com'])(
		'accepts %s',
		(origin) => {
			expect(productionOriginIssue(origin)).toBeUndefined();
		}
	);

	it.each([
		'http://teach.example.org',
		'https://localhost',
		'https://localhost:5173',
		'https://app.localhost',
		'https://127.0.0.1',
		'https://203.0.113.7',
		'https://[::1]',
		'https://teach',
		'https://teach.local',
		'http://localhost:5173'
	])('refuses %s', (origin) => {
		const issue = productionOriginIssue(origin);
		expect(issue?.variable).toBe('ORIGIN');
		// The message never repeats the value.
		expect(issue?.message).not.toContain(new URL(origin).hostname);
	});
});

describe('assertProductionOrigin', () => {
	it('refuses a bad origin when NODE_ENV is production', () => {
		expect(() =>
			assertProductionOrigin('http://localhost:5173', { NODE_ENV: 'production' })
		).toThrow(EnvError);
	});

	it('accepts a good origin when NODE_ENV is production', () => {
		expect(() =>
			assertProductionOrigin('https://teach.example.org', { NODE_ENV: 'production' })
		).not.toThrow();
	});

	it('leaves development, tests and local production builds alone', () => {
		expect(() => assertProductionOrigin('http://localhost:5173', {})).not.toThrow();
		expect(() =>
			assertProductionOrigin('http://localhost:5173', { NODE_ENV: 'test' })
		).not.toThrow();
	});
});
