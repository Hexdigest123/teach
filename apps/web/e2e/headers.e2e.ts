import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { createAccount, ownAddress, signInWithCode } from './admin-support.ts';
import { newInvitation } from './invitation-support.ts';
import { createAcceptedPerson, isolate, signInWithoutPage } from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. The headers are
// those of the production build, read from its answers for one request of every kind.

const permissions =
	'publickey-credentials-get=(self), publickey-credentials-create=(self), camera=(), microphone=(), geolocation=()';

/** What every answer that passes the hooks carries, whatever it is. */
function expectSecurityHeaders(
	response: APIResponse,
	referrer = 'strict-origin-when-cross-origin'
) {
	const headers = response.headers();
	const where = response.url();
	expect(headers['x-content-type-options'], where).toBe('nosniff');
	expect(headers['x-frame-options'], where).toBe('DENY');
	expect(headers['permissions-policy'], where).toBe(permissions);
	expect(headers['referrer-policy'], where).toBe(referrer);
}

/** Nothing for a signed-in person, and nothing of the sign-in, is kept by a browser or a proxy. */
function expectPrivate(response: APIResponse) {
	expect(response.headers()['cache-control'], response.url()).toBe('private, no-store');
}

/** A page also carries the content security policy, with the nonce of its own script. */

function expectPolicy(response: APIResponse) {
	const policy = response.headers()['content-security-policy'] ?? '';
	expect(policy, response.url()).toContain("default-src 'self'");
	expect(policy, response.url()).toContain("frame-ancestors 'none'");
	expect(policy, response.url()).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=_-]+'/);
}

/** A person with a session in the page, in a context of their own. */
async function signedIn(page: Page, baseURL: string | undefined) {
	await isolate(page);
	const person = await createAcceptedPerson({ name: 'Mia Member' });
	await signInWithoutPage(page, baseURL ?? '', person.email);
	return person;
}

test.describe('the security headers', () => {
	test('are on the pages of a visitor, and the invitation page keeps its stricter policy for referrers', async ({
		request
	}) => {
		for (const path of ['/sign-in', '/styleguide']) {
			const response = await request.get(path);
			expect(response.status(), path).toBe(200);
			expectSecurityHeaders(response);
			expectPolicy(response);
			// The sign-in page is private. What is public stays as it is.
			if (path === '/sign-in') expectPrivate(response);
			else expect(response.headers()['cache-control'] ?? '').not.toContain('no-store');
		}
		const invitation = await newInvitation();
		const page = await request.get(invitation.path, {
			headers: { 'x-forwarded-for': ownAddress() }
		});
		expect(page.status()).toBe(200);
		expectSecurityHeaders(page, 'same-origin');
		expectPolicy(page);
		// The invitation page and the health check say it for themselves, and keep it.
		expect(page.headers()['cache-control']).toBe('no-store');
	});

	test('are on the pages of a signed-in person and of an admin', async ({
		page,
		baseURL,
		browser
	}) => {
		await signedIn(page, baseURL);
		for (const path of ['/', '/settings/profile', '/settings/sessions', '/settings/passkeys']) {
			const response = await page.request.get(path);
			expect(response.status(), path).toBe(200);
			expectSecurityHeaders(response);
			expectPolicy(response);
			expectPrivate(response);
		}

		const context = await browser.newContext({
			baseURL,
			extraHTTPHeaders: { 'x-forwarded-for': ownAddress() }
		});
		const admin = await createAccount('admin');
		await signInWithCode(context, baseURL ?? '', admin.email);
		for (const path of ['/admin/invitations', '/admin/audit']) {
			const response = await context.request.get(path);
			expect(response.status(), path).toBe(200);
			expectSecurityHeaders(response);
			expectPolicy(response);
			expectPrivate(response);
		}
		await context.close();
	});

	test('are on the answers of form actions, whether the form is sent by the browser or by script', async ({
		page,
		baseURL
	}) => {
		await signedIn(page, baseURL);
		const headers = { origin: baseURL ?? '' };
		// A form that is refused: the page again, with the problem.
		const refused = await page.request.post('/settings/profile', {
			headers: { ...headers, accept: 'text/html' },
			form: { name: '', locale: 'de', timeZone: 'UTC' }
		});
		expect(refused.status()).toBe(400);
		expectSecurityHeaders(refused);
		expectPolicy(refused);
		expectPrivate(refused);
		// The same form sent by the script of the page, which gets JSON.
		const enhanced = await page.request.post('/settings/profile', {
			headers: { ...headers, 'x-sveltekit-action': 'true', accept: 'application/json' },
			form: { name: 'Mia', locale: 'de', timeZone: 'UTC' }
		});
		expect(enhanced.status()).toBe(200);
		expect(enhanced.headers()['content-type']).toContain('application/json');
		expectSecurityHeaders(enhanced);
		expectPrivate(enhanced);
	});

	test('are on the endpoints: the health check, the language switch, the confirmation of a code and Better Auth', async ({
		page,
		baseURL,
		request
	}) => {
		const health = await request.get('/health');
		expect(health.status()).toBe(200);
		expectSecurityHeaders(health);
		expect(health.headers()['cache-control']).toBe('no-store');

		await signedIn(page, baseURL);
		const headers = { origin: baseURL ?? '' };
		const language = await page.request.post('/settings/language', {
			headers,
			data: { locale: 'de' }
		});
		expect(language.status()).toBe(200);
		expectSecurityHeaders(language);
		expectPrivate(language);
		const confirmation = await page.request.post('/step-up/code', { headers, data: { code: 'x' } });
		expect(confirmation.status()).toBe(400);
		expectSecurityHeaders(confirmation);
		expectPrivate(confirmation);

		for (const path of [
			'/api/auth/passkey/generate-authenticate-options',
			'/api/auth/get-session',
			'/api/auth/no-such-path'
		]) {
			const response = await request.get(path, { headers: { 'x-forwarded-for': ownAddress() } });
			expectSecurityHeaders(response);
			expectPrivate(response);
		}
	});

	test('are on the error pages, as a page and as JSON', async ({ page, baseURL, request }) => {
		const missing = await request.get('/no/such/page');
		expect(missing.status()).toBe(404);
		expect(missing.headers()['content-type']).toContain('text/html');
		expectSecurityHeaders(missing);
		expectPolicy(missing);
		// A visitor's error page is nobody's secret. For a path that no route has, nobody is looked
		// up, and the page is the same for everyone. An error of a route is private for a person.
		expect(missing.headers()['cache-control'] ?? '').not.toContain('no-store');
		await signedIn(page, baseURL);
		const theirs = await page.request.get('/settings/language');
		expect(theirs.status()).toBe(405);
		expectSecurityHeaders(theirs);
		expectPrivate(theirs);

		// An endpoint that refuses a request answers with JSON when the caller asks for it.
		const refused = await page.request.post('/settings/language', {
			headers: { origin: baseURL ?? '', accept: 'application/json' },
			data: { locale: 'xx' }
		});
		expect(refused.status()).toBe(400);
		expect(refused.headers()['content-type']).toContain('application/json');
		expectSecurityHeaders(refused);
		expectPrivate(refused);
	});

	test('are not on the files of the build, which the adapter serves, but those are what they say they are', async ({
		request
	}) => {
		const html = await (await request.get('/sign-in')).text();
		// The page names its files relative to itself, as ./_app/immutable/....
		const assets = [...html.matchAll(/["'(](\.\/_app\/immutable\/[^"')\s]+\.(?:js|css))/g)].map(
			(match) => new URL(match[1] ?? '', 'http://localhost/sign-in').pathname
		);
		expect(assets.length).toBeGreaterThan(0);
		for (const asset of assets.slice(0, 4)) {
			const response = await request.get(asset);
			expect(response.status(), asset).toBe(200);
			// A script is a script and a style sheet is a style sheet, so nothing is sniffed from
			// them, and they never change under their name.
			expect(response.headers()['content-type'], asset).toMatch(
				asset.endsWith('.css') ? /^text\/css/ : /^(text|application)\/javascript/
			);
			expect(response.headers()['cache-control'], asset).toContain('immutable');
			expect(response.headers()['cache-control'], asset).not.toContain('no-store');
		}
	});
});
