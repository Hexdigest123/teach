import { expect, test } from '@playwright/test';
import { languageIs, pickFromMenu, themeIs } from './menu-support.ts';

// These tests open the sign-in page: the shell around it is the same on every page, and
// it is the one page that works for someone who is not signed in.

test.describe('language', () => {
	test('a German browser starts in German and can switch to English', async ({ page }) => {
		await page.goto('/sign-in');
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anmelden');

		await pickFromMenu(page, 'Sprache', 'English');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');

		// The choice is kept, although the browser still asks for German.
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		await expect(languageIs(page, 'English')).toBeVisible();
	});

	test.describe('an English browser', () => {
		test.use({ locale: 'en-GB' });

		test('starts in English', async ({ page }) => {
			await page.goto('/sign-in');
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in');
		});
	});

	test.describe('a browser in a language the app does not have', () => {
		test.use({ locale: 'fr-FR' });

		test('falls back to German', async ({ page }) => {
			await page.goto('/sign-in');
			await expect(page.locator('html')).toHaveAttribute('lang', 'de');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Anmelden');
		});
	});
});

test.describe('theme', () => {
	const light = 'rgb(249, 246, 242)';
	const dark = 'rgb(22, 21, 44)';

	test('follows the system until one is chosen, then keeps the choice', async ({ page }) => {
		const html = page.locator('html');
		const body = page.locator('body');

		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto('/sign-in');
		await expect(html).toHaveAttribute('data-theme', 'system');
		await expect(body).toHaveCSS('background-color', dark);

		await page.emulateMedia({ colorScheme: 'light' });
		await expect(body).toHaveCSS('background-color', light);

		await pickFromMenu(page, 'Farbschema', 'Dunkel');
		await expect(html).toHaveAttribute('data-theme', 'dark');
		await expect(body).toHaveCSS('background-color', dark);

		// After a reload the server writes the theme into the page itself.
		await page.reload();
		await expect(html).toHaveAttribute('data-theme', 'dark');
		await expect(body).toHaveCSS('background-color', dark);
		await expect(themeIs(page, 'Dunkel')).toBeVisible();
	});

	test('the server renders the theme from the cookie', async ({ request }) => {
		const response = await request.get('/sign-in', { headers: { cookie: 'theme=dark' } });
		const page = await response.text();
		expect(page).toContain('data-theme="dark"');
		expect(page).toContain('<meta name="color-scheme" content="dark"');
	});

	test('a cookie with an unknown value is not written into the page', async ({ request }) => {
		const response = await request.get('/sign-in', {
			headers: { cookie: 'theme=dark%22%3E%3Cscript%3Ealert(1)%3C/script%3E' }
		});
		const page = await response.text();
		expect(page).toContain('data-theme="system"');
		expect(page).not.toContain('alert(1)');
	});
});

test.describe('before the page is interactive', () => {
	test('controls that need JavaScript are disabled', async ({ request }) => {
		const response = await request.get('/sign-in');
		const triggers = (await response.text()).match(/<button[^>]*aria-haspopup="menu"[^>]*>/g) ?? [];
		expect(triggers).toHaveLength(2);
		for (const trigger of triggers) expect(trigger).toContain('disabled');
	});
});

test.describe('keyboard', () => {
	test('the first tab stop skips to the content', async ({ page }) => {
		await page.goto('/sign-in');
		await page.keyboard.press('Tab');
		const skip = page.getByRole('link', { name: 'Zum Inhalt springen' });
		await expect(skip).toBeFocused();
		await expect(skip).toBeInViewport();

		await page.keyboard.press('Enter');
		await expect(page.locator('main')).toBeFocused();
	});
});
