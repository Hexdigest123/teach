import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { brandName } from './brand';
import { errorAction, errorKind, technicalMessage, type ErrorKind } from './error-page';

describe('errorKind', () => {
	it.each<[number, ErrorKind]>([
		[401, 'signed-out'],
		[403, 'forbidden'],
		[404, 'not-found'],
		[429, 'too-many'],
		[503, 'unavailable'],
		[500, 'failed'],
		[400, 'failed'],
		[418, 'failed'],
		[502, 'failed']
	])('maps %d to %s', (status, kind) => {
		expect(errorKind(status)).toBe(kind);
	});
});

describe('errorAction', () => {
	it('sends a signed-out person to sign in, a refused or lost one to the start page, the rest to a reload', () => {
		expect(errorAction('signed-out')).toBe('sign-in');
		expect(errorAction('forbidden')).toBe('home');
		expect(errorAction('not-found')).toBe('home');
		expect(errorAction('too-many')).toBe('retry');
		expect(errorAction('unavailable')).toBe('retry');
		expect(errorAction('failed')).toBe('retry');
	});
});

describe('technicalMessage', () => {
	it('gives the message of the server only to the development server', () => {
		expect(technicalMessage('Only admins may do this', true)).toBe('Only admins may do this');
		expect(technicalMessage('Only admins may do this', false)).toBe('');
	});

	it('gives nothing when there is no message', () => {
		expect(technicalMessage(undefined, true)).toBe('');
		expect(technicalMessage('', true)).toBe('');
	});
});

describe('error.html', () => {
	const html = readFileSync(new URL('../error.html', import.meta.url), 'utf8');
	const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');

	/** Every `--name: light-dark(...)` of a style sheet, by name. */
	function colours(css: string): Map<string, string> {
		const found = new Map<string, string>();
		for (const match of css.matchAll(/--([a-z-]+):\s*(light-dark\([^)]*\))/g)) {
			found.set(match[1] ?? '', match[2] ?? '');
		}
		return found;
	}

	it('does not show the words the server gave to the error', () => {
		expect(html).not.toContain('%sveltekit.error.message%');
	});

	it('names the product as the interface does', () => {
		expect(html).toContain(`<p class="brand">${brandName}</p>`);
	});

	it('says one sentence per status in German and in English', () => {
		const statuses = ['401', '403', '404', '429', '503', 'other'];
		for (const language of ['de', 'en']) {
			const section = html.split(`<section lang="${language}">`)[1]?.split('</section>')[0] ?? '';
			const found = [...section.matchAll(/class="v" data-for="([a-z0-9]+)"/g)].map((m) => m[1]);
			expect(found).toEqual(statuses);
			for (const variant of section.split('class="v"').slice(1)) {
				expect(variant).toMatch(/<h1>[^<]+<\/h1>/);
				expect(variant).toMatch(/<a href="[^"]*">[^<]+<\/a>/);
			}
		}
	});

	it('takes the status from the template and shows the sentence of that status', () => {
		expect(html).toContain('<body data-status="%sveltekit.status%">');
		for (const status of ['401', '403', '404', '429', '503']) {
			expect(html).toContain(`body[data-status='${status}'] .v[data-for='${status}']`);
		}
	});

	it('uses the colours of the tokens, under their names', () => {
		const own = colours(html);
		const shared = colours(tokens);
		expect(own.size).toBeGreaterThan(0);
		for (const [name, value] of own) expect(shared.get(name), name).toBe(value);
	});
});
