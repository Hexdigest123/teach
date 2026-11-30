import type { Cookies } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { cookieName, extractLocaleFromRequest } from '#lib/paraglide/runtime.js';
import { followLanguage, withLanguage } from './language.ts';

describe('withLanguage', () => {
	it('makes Paraglide read the language of the account, whatever the browser sent', () => {
		const request = new Request('http://localhost/settings', {
			headers: {
				cookie: `theme=dark; ${cookieName}=en; other=1`,
				'accept-language': 'en-GB,en;q=0.9'
			}
		});
		expect(extractLocaleFromRequest(request)).toBe('en');
		expect(extractLocaleFromRequest(withLanguage(request, 'de'))).toBe('de');
	});

	it('works for a browser that sent no cookie at all, and keeps the other cookies', () => {
		const request = new Request('http://localhost/', { headers: { 'accept-language': 'en' } });
		const changed = withLanguage(request, 'de');
		expect(extractLocaleFromRequest(changed)).toBe('de');
		const other = withLanguage(
			new Request('http://localhost/', { headers: { cookie: 'theme=dark' } }),
			'en'
		);
		expect(other.headers.get('cookie')).toBe(`theme=dark; ${cookieName}=en`);
	});

	it('keeps the method, the address and the body of the request', async () => {
		const request = new Request('http://localhost/settings/profile?x=1', {
			method: 'POST',
			body: new URLSearchParams({ name: 'Ada' })
		});
		const changed = withLanguage(request, 'en');
		expect(changed.method).toBe('POST');
		expect(changed.url).toBe('http://localhost/settings/profile?x=1');
		expect((await changed.formData()).get('name')).toBe('Ada');
	});
});

describe('followLanguage', () => {
	function cookiesWith(initial: Record<string, string>) {
		const jar = new Map(Object.entries(initial));
		const written: { name: string; value: string; options: object }[] = [];
		const cookies = {
			get: (name: string) => jar.get(name),
			set: (name: string, value: string, options: object) => {
				jar.set(name, value);
				written.push({ name, value, options });
			}
		} as unknown as Cookies;
		return { cookies, written };
	}

	it('writes the cookie when it says another language, readable by the page', () => {
		const { cookies, written } = cookiesWith({ [cookieName]: 'en' });
		followLanguage(cookies, 'de', false);
		expect(written).toHaveLength(1);
		expect(written[0]).toMatchObject({
			name: cookieName,
			value: 'de',
			options: { path: '/', httpOnly: false, sameSite: 'lax', secure: false }
		});
	});

	it('writes it when there is none, and marks it Secure on https', () => {
		const { cookies, written } = cookiesWith({});
		followLanguage(cookies, 'en', true);
		expect(written[0]?.options).toMatchObject({ secure: true });
	});

	it('writes nothing when the cookie says it already', () => {
		const { cookies, written } = cookiesWith({ [cookieName]: 'de' });
		followLanguage(cookies, 'de', false);
		expect(written).toEqual([]);
	});
});
