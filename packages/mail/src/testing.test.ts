import { describe, expect, it } from 'vitest';
import { extractCode, extractLink, waitForMessage } from './testing';

const codeMessage = {
	text: 'Dein Anmeldecode\n\nGib diesen Code ein:\n\n483920\n\nDer Code ist 10 Minuten gültig.\n'
};

const linkMessage = {
	text: [
		'Einladung zu teach',
		'',
		'Einladung annehmen:',
		'https://teach.example.org/invitation/Xk3j9Zq2?ref=mail&lang=de',
		'',
		'Einstellungen:',
		'https://teach.example.org/settings',
		''
	].join('\n')
};

describe('extractCode', () => {
	it('returns the six digits on a line of their own', () => {
		expect(extractCode(codeMessage)).toBe('483920');
	});

	it('does not take digits from a sentence', () => {
		expect(() => extractCode({ text: 'Der Code ist 10 Minuten gültig, Jahr 2026.\n' })).toThrow(
			'no sign-in code'
		);
	});

	it('does not take a number with more than six digits', () => {
		expect(() => extractCode({ text: '1234567\n' })).toThrow('no sign-in code');
	});

	it('takes another shape of code when asked to', () => {
		expect(extractCode({ text: 'x\nK7M2QX\n' }, /^([A-Z0-9]{6})$/m)).toBe('K7M2QX');
	});
});

describe('extractLink', () => {
	it('returns the first link', () => {
		expect(extractLink(linkMessage)).toBe(
			'https://teach.example.org/invitation/Xk3j9Zq2?ref=mail&lang=de'
		);
	});

	it('returns the first link with the given start', () => {
		expect(extractLink(linkMessage, { startsWith: 'https://teach.example.org/settings' })).toBe(
			'https://teach.example.org/settings'
		);
	});

	it('throws when no link fits', () => {
		expect(() => extractLink(linkMessage, { startsWith: 'https://other.example.org/' })).toThrow(
			'no matching link'
		);
		expect(() => extractLink(codeMessage)).toThrow('no matching link');
	});
});

describe('waitForMessage', () => {
	it.each([
		['a quotation mark', 'a"b@example.test'],
		['a line break', 'a@example.test\nb@example.test'],
		['a backslash', 'a\\b@example.test']
	])('refuses an address with %s', async (_name, address) => {
		await expect(waitForMessage(address, { timeoutMs: 50 })).rejects.toThrow('plain email address');
	});

	it('says how to start Mailpit when it is not reachable', async () => {
		await expect(
			waitForMessage('a@example.test', { baseUrl: 'http://127.0.0.1:1', timeoutMs: 50 })
		).rejects.toThrow('bun run infra:up');
	});
});
