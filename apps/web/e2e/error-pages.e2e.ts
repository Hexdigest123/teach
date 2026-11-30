import { expect, test } from '@playwright/test';
import { createAccount, signInWithCode } from './admin-support.ts';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running.

// The guard's own words. They belong in the log and nowhere on a page.
const guardText = 'Only admins may do this';
// The page colour of the light theme: a browser's default page is white.
const lightSurface = 'rgb(249, 246, 242)';

const languages = [
	{
		locale: 'de-DE',
		lang: 'de',
		missing: 'Seite nicht gefunden',
		home: 'Zur Startseite'
	},
	{
		locale: 'en-GB',
		lang: 'en',
		missing: 'Page not found',
		home: 'Go to the start page'
	}
];

for (const { locale, lang, missing, home } of languages) {
	test.describe(`in ${lang}`, () => {
		test.use({ locale, colorScheme: 'light' });

		test('a member who opens an admin page gets a styled page in both languages', async ({
			context,
			page,
			baseURL
		}) => {
			const member = await createAccount('member');
			await signInWithCode(context, baseURL ?? '', member.email);

			for (const url of ['/admin', '/admin/audit']) {
				const response = await page.goto(url);
				expect(response?.status(), url).toBe(403);

				// The answer is given before the app can render, so the page carries both languages.
				await expect(page.getByRole('heading', { level: 1, name: 'Kein Zugriff' })).toBeVisible();
				await expect(page.getByRole('heading', { level: 1, name: 'No access' })).toBeVisible();
				await expect(page.locator('html')).toHaveAttribute('lang', 'de');
				await expect(page.locator('section[lang="en"]')).toBeVisible();
				await expect(page.locator('body')).not.toContainText(guardText);
				await expect(page.locator('body')).not.toContainText('Forbidden');
				await expect(page.locator('body')).toHaveCSS('background-color', lightSurface);

				// The sentences of the other statuses are in the file and hidden by the status.
				await expect(page.getByText('Seite nicht gefunden')).toBeHidden();
				await expect(page.getByText('Too many requests')).toBeHidden();

				const way = page.getByRole('link', { name: home });
				await expect(way).toHaveAttribute('href', '/');
				expect((await way.boundingBox())?.height).toBeGreaterThanOrEqual(44);
			}
			await page.getByRole('link', { name: home }).click();
			await expect(page).toHaveURL(new RegExp(`^${(baseURL ?? '').replace(/\./g, '\\.')}/$`));
		});

		test('a visit to a path that does not exist shows the page of the app, in the language of the browser', async ({
			page
		}) => {
			const response = await page.goto(`/no-such-page-${Date.now().toString(36)}`);
			expect(response?.status()).toBe(404);

			await expect(page.getByRole('heading', { level: 1, name: missing })).toBeVisible();
			await expect(page.locator('html')).toHaveAttribute('lang', lang);
			await expect(page).toHaveTitle(`${missing} · teach`);
			await expect(page.getByRole('banner')).toBeVisible();
			await expect(page.locator('body')).not.toContainText('Not Found');
			await expect(page.locator('body')).toHaveCSS('background-color', lightSurface);
			// The page of the app speaks one language; the static page speaks both.
			await expect(page.getByRole('heading', { name: 'Kein Zugriff' })).toHaveCount(0);

			const way = page.getByRole('link', { name: home });
			await expect(way).toBeVisible();
			expect((await way.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		});
	});
}

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test('both pages fit the width of the screen', async ({ context, page, baseURL }) => {
		const member = await createAccount('member');
		await signInWithCode(context, baseURL ?? '', member.email);
		for (const url of ['/admin', `/no-such-page-${Date.now().toString(36)}`]) {
			await page.goto(url);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow, url).toBeLessThanOrEqual(0);
		}
	});
});
