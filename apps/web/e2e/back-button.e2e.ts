import { expect, test, type Page } from '@playwright/test';
import { createAccount, ownAddress, signInWithCode } from './admin-support.ts';
import { createAcceptedPerson, isolate, signInWithoutPage } from './support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running.
//
// The back/forward cache of a browser brings a page back exactly as it was, whoever is signed
// in now, unless the page said `no-store`. Playwright's Chromium has that cache off, but it still
// says, for a page it did not restore, why not: `MainResourceHasCacheControlNoStore` is the
// reason that this test asks for, beside the page that is shown after going back.

/** The reasons that the browser gives for not restoring the page that Back returns to. */
async function watchBackForwardCache(page: Page): Promise<string[]> {
	const session = await page.context().newCDPSession(page);
	await session.send('Page.enable');
	const reasons: string[] = [];
	session.on('Page.backForwardCacheNotUsed', (event) => {
		for (const explanation of event.notRestoredExplanations) reasons.push(explanation.reason);
	});
	return reasons;
}

const signOutButton = { name: 'Abmelden' };

test.describe('the Back button', () => {
	test('does not bring back a page of a person who has signed out', async ({ page, baseURL }) => {
		await isolate(page);
		const person = await createAcceptedPerson({ name: 'Mia Member' });
		await signInWithoutPage(page, baseURL ?? '', person.email);
		const accountNav = page.getByRole('navigation', { name: 'Konto' });
		await page.goto('/settings/sessions');
		await expect(page.getByRole('list', { name: 'Deine Sitzungen' })).toBeVisible();
		const reasons = await watchBackForwardCache(page);
		await accountNav.getByRole('button', signOutButton).click();
		await expect(page).toHaveURL('/sign-in');

		await page.goBack();
		// The page is asked for again, and the answer is to sign in.
		await expect(page).toHaveURL(/\/sign-in/);
		await expect.poll(() => reasons).toContain('MainResourceHasCacheControlNoStore');
		await expect(page.getByRole('list', { name: 'Deine Sitzungen' })).toHaveCount(0);
		await expect(accountNav).toHaveCount(0);
	});

	test('does not bring back a page of the admin area either', async ({ browser, baseURL }) => {
		const context = await browser.newContext({
			baseURL,
			locale: 'de-DE',
			extraHTTPHeaders: { 'x-forwarded-for': ownAddress() }
		});
		const admin = await createAccount('admin');
		await signInWithCode(context, baseURL ?? '', admin.email);
		const page = await context.newPage();
		await page.goto('/admin/invitations');
		await expect(page.locator('form[action="?/create"]')).toBeVisible();
		const reasons = await watchBackForwardCache(page);
		await page
			.getByRole('navigation', { name: 'Konto' })
			.getByRole('button', signOutButton)
			.click();
		await expect(page).toHaveURL('/sign-in');

		await page.goBack();
		await expect(page).toHaveURL(/\/sign-in/);
		await expect.poll(() => reasons).toContain('MainResourceHasCacheControlNoStore');
		await expect(page.locator('form[action="?/create"]')).toHaveCount(0);
		await context.close();
	});
});
