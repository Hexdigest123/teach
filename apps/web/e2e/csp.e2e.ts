import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { signOutByMenu } from './menu-support.ts';
import { createAccount, ownAddress, signInWithCode } from './admin-support.ts';
import { newInvitation } from './invitation-support.ts';
import { addAuthenticator, de, suppressAutofill } from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running. The content security
// policy is the one the server sends; this test walks the screens a person uses, with a passkey
// made by a virtual authenticator, and fails on anything the browser says about the policy.

const named = (page: Page) => page.getByLabel('Dein Name');
const accountNav = (page: Page) => page.getByRole('navigation', { name: 'Konto' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });

/**
 * Collects what the browser reports about the policy of every page of the context: the
 * `securitypolicyviolation` events, which say what was blocked and by which directive, and the
 * messages of the console, and script errors, which say the same in words.
 */
async function watch(context: BrowserContext, found: string[]): Promise<void> {
	await context.exposeFunction('reportViolation', (report: string) => found.push(report));
	await context.addInitScript(() => {
		document.addEventListener('securitypolicyviolation', (event) => {
			const report = JSON.stringify({
				at: location.pathname,
				directive: event.violatedDirective,
				blocked: event.blockedURI,
				sample: event.sample.slice(0, 80)
			});
			void (window as unknown as { reportViolation: (report: string) => void }).reportViolation(
				report
			);
		});
	});
	context.on('page', (page) => {
		page.on('console', (message) => {
			if (/content security policy|refused to|violates/i.test(message.text())) {
				found.push(`console: ${message.text().slice(0, 240)}`);
			}
		});
		page.on('pageerror', (error) => found.push(`error: ${error.message.slice(0, 240)}`));
	});
}

async function newContext(browser: Browser, baseURL: string | undefined, found: string[]) {
	const context = await browser.newContext({
		baseURL,
		locale: 'de-DE',
		extraHTTPHeaders: { 'x-forwarded-for': ownAddress() }
	});
	await watch(context, found);
	return context;
}

/** Opens a page and waits until it has loaded everything, so that a late violation is seen. */
async function visit(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await expect(heading(page)).toBeVisible();
	await page.evaluate(() => document.fonts.ready);
	await page.waitForLoadState('networkidle');
}

test.describe('the content security policy', () => {
	test('is sent with every page, and forbids what the app does not need', async ({ request }) => {
		const response = await request.get('/sign-in');
		const policy = response.headers()['content-security-policy'] ?? '';
		const directives = Object.fromEntries(
			policy.split(';').map((part) => {
				const [name, ...values] = part.trim().split(/\s+/);
				return [name, values];
			})
		);
		expect(directives['default-src']).toEqual(["'self'"]);
		expect(directives['object-src']).toEqual(["'none'"]);
		expect(directives['base-uri']).toEqual(["'self'"]);
		expect(directives['form-action']).toEqual(["'self'"]);
		expect(directives['frame-ancestors']).toEqual(["'none'"]);
		expect(directives['connect-src']).toEqual(["'self'"]);
		expect(directives['img-src']).toEqual(["'self'", 'data:']);
		expect(directives['font-src']).toEqual(["'self'"]);
		// Style sheets are files; the one inline style that is allowed is the page of src/error.html,
		// by its hash. Inline style attributes are the one other thing, and nothing else is.
		const styles = directives['style-src'] ?? [];
		expect(styles.filter((value) => !value.startsWith("'sha256-"))).toEqual(["'self'"]);
		expect(styles.filter((value) => value.startsWith("'sha256-"))).toHaveLength(1);
		expect(directives['style-src-attr']).toEqual(["'unsafe-inline'"]);
		// Scripts: the site's own files and the one that SvelteKit writes into the page, by nonce.
		const scripts = directives['script-src'] ?? [];
		expect(scripts.filter((value) => !value.startsWith("'nonce-"))).toEqual(["'self'"]);
		expect(scripts.some((value) => value.startsWith("'nonce-"))).toBe(true);
		expect(policy).not.toContain('unsafe-eval');
		expect(directives['script-src']).not.toContain("'unsafe-inline'");

		// Every script in the page that is not a file has the nonce.
		const html = await response.text();
		const nonce = scripts.find((value) => value.startsWith("'nonce-"))?.slice(7, -1) ?? '';
		const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)([^>]*)>/g)];
		expect(inline.length).toBeGreaterThan(0);
		for (const [, attributes] of inline) expect(attributes).toContain(`nonce="${nonce}"`);
	});

	test('leaves the static error page styled, when the policy is put on it', async ({
		browser,
		baseURL,
		request
	}) => {
		// The page for a refusal of the guard is made before the app can render, and SvelteKit
		// sends no policy with it today. It must also work if a policy is put on it by whatever
		// stands in front: here by serving it with the policy of the pages.
		const policy = (await request.get('/sign-in')).headers()['content-security-policy'] ?? '';
		expect(policy).toContain("style-src 'self'");
		const found: string[] = [];
		const context = await newContext(browser, baseURL, found);
		const member = await createAccount('member');
		await signInWithCode(context, baseURL ?? '', member.email);
		const page = await context.newPage();
		await page.route('**/admin/audit', async (route) => {
			const response = await route.fetch();
			await route.fulfill({
				response,
				headers: { ...response.headers(), 'content-security-policy': policy }
			});
		});
		const response = await page.goto('/admin/audit');
		expect(response?.status()).toBe(403);
		expect(await response?.headerValue('content-security-policy')).toBe(policy);
		await expect(page.getByRole('heading', { level: 1, name: 'Kein Zugriff' })).toBeVisible();
		// The colour of the light theme, which only the style of the page gives it.
		await page.emulateMedia({ colorScheme: 'light' });
		await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(249, 246, 242)');
		await page.waitForLoadState('networkidle');
		expect(found).toEqual([]);
		await context.close();
	});

	test('is not broken by anything on the screens a person uses, in a browser, with a passkey', async ({
		browser,
		baseURL
	}) => {
		test.setTimeout(180_000);
		const origin = baseURL ?? '';
		const found: string[] = [];

		await test.step('the sign-in page, the style guide with its formulas', async () => {
			const context = await newContext(browser, baseURL, found);
			const page = await context.newPage();
			await visit(page, '/sign-in');
			await visit(page, '/styleguide');
			await expect(page.locator('.rendered-content .katex-display')).toHaveCount(2);
			await context.close();
		});

		await test.step('the admin area, and an invitation sent from it', async () => {
			const context = await newContext(browser, baseURL, found);
			const admin = await createAccount('admin');
			await signInWithCode(context, origin, admin.email);
			const page = await context.newPage();
			await visit(page, '/admin/invitations');
			const form = page.locator('form[action="?/create"]');
			await form.getByLabel('E-Mail-Adresse').fill(`csp.${Date.now().toString(36)}@example.test`);
			await form.getByRole('button', { name: 'Einladung senden' }).click();
			await expect(page.getByRole('status')).toBeVisible();
			await visit(page, '/admin/audit');
			await visit(page, '/admin');
			await context.close();
		});

		await test.step('the invitation, the welcome page, the settings, signing out and in with the passkey', async () => {
			const invitation = await newInvitation();
			const context = await newContext(browser, baseURL, found);
			const page = await context.newPage();
			await suppressAutofill(page);
			const authenticator = await addAuthenticator(page);

			await page.goto(invitation.path);
			await expect(heading(page)).toHaveText('Einladung annehmen');
			await named(page).fill('Anna Beispiel');
			await page.getByRole('button', { name: 'Konto anlegen' }).click();
			await expect(page).toHaveURL('/welcome');
			await page.getByRole('button', { name: 'Passkey hinzufügen' }).click();
			await expect(heading(page)).toHaveText('Passkey hinzugefügt');
			expect(await authenticator.credentials()).toHaveLength(1);
			await page.getByRole('button', { name: 'Weiter' }).click();
			await expect(page).toHaveURL('/');

			await visit(page, '/settings/profile');
			await visit(page, '/settings/sessions');
			await visit(page, '/settings/passkeys');
			// The dialog of the page, opened and closed again.
			await page
				.getByRole('button', { name: /entfernen$/ })
				.first()
				.click();
			await expect(page.getByRole('dialog', { name: 'Passkey entfernen?' })).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(page.getByRole('dialog')).toHaveCount(0);

			await signOutByMenu(page);
			await expect(page).toHaveURL('/sign-in');
			await page.getByRole('button', { name: de.passkeyButton }).click();
			await expect(page).toHaveURL('/');
			await expect(accountNav(page)).toContainText('Anna Beispiel');
			await context.close();
		});

		// Whatever the browser said, and it said nothing.
		expect(found).toEqual([]);
	});
});
