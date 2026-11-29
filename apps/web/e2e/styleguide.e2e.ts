import { expect, test, type Page } from '@playwright/test';

const themes = ['light', 'dark'] as const;

async function open(page: Page, theme: (typeof themes)[number]) {
	await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
	await page.goto('/styleguide');
	await page.evaluate(() => document.fonts.ready);
}

for (const theme of themes) {
	test.describe(`the style guide in the ${theme} theme`, () => {
		test('shows the type scale, the palette, the controls and a rendered task', async ({
			page
		}) => {
			await open(page, theme);

			for (const name of ['Schrift', 'Farben', 'Bedienelemente', 'Aufgabe mit Formeln']) {
				await expect(page.getByRole('heading', { level: 2, name })).toBeVisible();
			}
			await expect(page.locator('[data-palette="roles"] > li')).toHaveCount(10);
			await expect(page.locator('[data-palette="courses"] > li')).toHaveCount(8);
			await expect(page.getByRole('button', { name: 'Sitzung starten' }).first()).toBeVisible();
			await expect(page.getByRole('progressbar')).toBeVisible();
			await expect(page.locator('.rendered-content .katex-display')).toHaveCount(2);
		});

		test('does not scroll sideways on a phone', async ({ page }) => {
			await page.setViewportSize({ width: 360, height: 740 });
			await open(page, theme);
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth
			);
			expect(overflow).toBe(0);
		});
	});
}

test('text is set in Roboto and code in Roboto Mono, both served by the app', async ({ page }) => {
	const fontRequests: string[] = [];
	page.on('request', (request) => {
		if (request.resourceType() === 'font') fontRequests.push(new URL(request.url()).origin);
	});
	await open(page, 'light');

	const families = await page.evaluate(() => ({
		loaded:
			document.fonts.check('16px "Roboto Variable"') &&
			document.fonts.check('16px "Roboto Mono Variable"'),
		body: getComputedStyle(document.body).fontFamily,
		task: getComputedStyle(document.querySelector('.rendered-content p')!).fontFamily,
		code: getComputedStyle(document.querySelector('.rendered-content pre code')!).fontFamily
	}));
	expect(families.loaded).toBe(true);
	expect(families.body).toMatch(/^"?Roboto Variable/);
	expect(families.task).toMatch(/^"?Roboto Variable/);
	expect(families.code).toMatch(/^"?Roboto Mono Variable/);

	// Nothing is requested from a font service.
	expect(fontRequests.length).toBeGreaterThan(0);
	expect(new Set(fontRequests)).toEqual(new Set([new URL(page.url()).origin]));
});

test.describe('controls', () => {
	test('a button is chunky, sinks when pressed and is flat when disabled', async ({ page }) => {
		await open(page, 'light');
		const primary = page.getByRole('button', { name: 'Sitzung starten' }).first();
		const disabled = page.getByRole('button', { name: 'Nicht verfügbar' });

		await expect(primary).toHaveCSS('border-top-width', '2px');
		await expect(primary).toHaveCSS('border-radius', '16px');
		// The lower edge: four pixels in the deep shade of the accent.
		await expect(primary).toHaveCSS('box-shadow', 'rgb(13, 106, 187) 0px 4px 0px 0px');
		expect((await primary.boundingBox())?.height).toBeGreaterThanOrEqual(48);

		await primary.hover();
		await page.mouse.down();
		await expect(primary).toHaveCSS('box-shadow', 'rgb(13, 106, 187) 0px 1px 0px 0px');
		await page.mouse.up();

		await expect(disabled).toBeDisabled();
		await expect(disabled).toHaveCSS('box-shadow', 'none');
	});

	test('the progress bar has one segment per task and says where it is', async ({ page }) => {
		await open(page, 'light');
		const bar = page.getByRole('progressbar', { name: 'Fortschritt der Sitzung' });

		await expect(bar.locator('.segment')).toHaveCount(11);
		await expect(bar).toHaveAttribute('aria-valuetext', '4 von 11');
		await expect(bar.locator('.segment.filled')).toHaveCount(4);

		await page.getByRole('button', { name: 'Nächste Aufgabe' }).click();
		await expect(bar).toHaveAttribute('aria-valuetext', '5 von 11');
		await expect(bar.locator('.segment.filled')).toHaveCount(5);

		await page.getByRole('button', { name: 'Zurücksetzen' }).click();
		await expect(bar).toHaveAttribute('aria-valuenow', '0');
		await expect(bar.locator('.segment.filled')).toHaveCount(0);
	});

	test('the controls work from the keyboard', async ({ page }) => {
		await open(page, 'light');
		const next = page.getByRole('button', { name: 'Nächste Aufgabe' });
		await next.focus();
		await page.keyboard.press('Enter');
		await page.keyboard.press('Space');
		await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '6 von 11');
	});
});

// The baselines are made on a developer machine. A CI runner draws text a
// little differently, so there the comparison would fail without a real change.
test.describe('how the style guide looks', () => {
	test.skip(!!process.env.CI, 'baselines are made on a developer machine');

	for (const theme of themes) {
		for (const [language, locale] of [
			['de', 'de-DE'],
			['en', 'en-GB']
		] as const) {
			test.describe(`${theme}, ${language}`, () => {
				test.use({ locale, viewport: { width: 1000, height: 800 } });

				test('matches its screenshot', async ({ page }) => {
					await open(page, theme);
					await expect(page).toHaveScreenshot(`styleguide-${theme}-${language}.png`, {
						fullPage: true,
						animations: 'disabled',
						maxDiffPixelRatio: 0.01
					});
				});
			});
		}
	}
});
