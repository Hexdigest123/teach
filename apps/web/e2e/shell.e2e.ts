import { expect, test } from '@playwright/test';

test.describe('language', () => {
	test('a German browser starts in German and can switch to English', async ({ page }) => {
		await page.goto('/');
		await expect(page.locator('html')).toHaveAttribute('lang', 'de');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heute');

		await page.getByLabel('Sprache').selectOption('en');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');

		// The choice is kept, although the browser still asks for German.
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');
		await expect(page.getByLabel('Language')).toHaveValue('en');
	});

	test.describe('an English browser', () => {
		test.use({ locale: 'en-GB' });

		test('starts in English', async ({ page }) => {
			await page.goto('/');
			await expect(page.locator('html')).toHaveAttribute('lang', 'en');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Today');
		});
	});

	test.describe('a browser in a language the app does not have', () => {
		test.use({ locale: 'fr-FR' });

		test('falls back to German', async ({ page }) => {
			await page.goto('/');
			await expect(page.locator('html')).toHaveAttribute('lang', 'de');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('Heute');
		});
	});
});

test.describe('theme', () => {
	const light = 'rgb(251, 250, 247)';
	const dark = 'rgb(23, 24, 27)';

	test('follows the system until one is chosen, then keeps the choice', async ({ page }) => {
		const html = page.locator('html');
		const body = page.locator('body');

		await page.emulateMedia({ colorScheme: 'dark' });
		await page.goto('/');
		await expect(html).toHaveAttribute('data-theme', 'system');
		await expect(body).toHaveCSS('background-color', dark);

		await page.emulateMedia({ colorScheme: 'light' });
		await expect(body).toHaveCSS('background-color', light);

		await page.getByLabel('Farbschema').selectOption('dark');
		await expect(html).toHaveAttribute('data-theme', 'dark');
		await expect(body).toHaveCSS('background-color', dark);

		// After a reload the server writes the theme into the page itself.
		await page.reload();
		await expect(html).toHaveAttribute('data-theme', 'dark');
		await expect(body).toHaveCSS('background-color', dark);
		await expect(page.getByLabel('Farbschema')).toHaveValue('dark');
	});

	test('the server renders the theme from the cookie', async ({ request }) => {
		const response = await request.get('/', { headers: { cookie: 'theme=dark' } });
		const page = await response.text();
		expect(page).toContain('data-theme="dark"');
		expect(page).toContain('<meta name="color-scheme" content="dark"');
	});

	test('a cookie with an unknown value is not written into the page', async ({ request }) => {
		const response = await request.get('/', {
			headers: { cookie: 'theme=dark%22%3E%3Cscript%3Ealert(1)%3C/script%3E' }
		});
		const page = await response.text();
		expect(page).toContain('data-theme="system"');
		expect(page).not.toContain('alert(1)');
	});
});

test.describe('before the page is interactive', () => {
	test('controls that need JavaScript are disabled', async ({ request }) => {
		const response = await request.get('/');
		const selects = (await response.text()).match(/<select[^>]*>/g) ?? [];
		expect(selects).toHaveLength(2);
		for (const select of selects) expect(select).toContain('disabled');
	});
});

test.describe('keyboard', () => {
	test('the first tab stop skips to the content', async ({ page }) => {
		await page.goto('/');
		await page.keyboard.press('Tab');
		const skip = page.getByRole('link', { name: 'Zum Inhalt springen' });
		await expect(skip).toBeFocused();
		await expect(skip).toBeInViewport();

		await page.keyboard.press('Enter');
		await expect(page.locator('main')).toBeFocused();
	});
});
