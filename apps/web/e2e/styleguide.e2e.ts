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

			for (const name of [
				'Schrift',
				'Farben',
				'Bedienelemente',
				'Formularfelder',
				'Rückmeldungen',
				'Tabellen und Navigation',
				'Seiten und Meldungen',
				'Dialoge',
				'Symbole und Logo',
				'Aufgabe mit Formeln'
			]) {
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
		// The body is the deep shade of the accent with a white label; the lower edge is a
		// border of four pixels inside the button, which is as high as a field: 48 px.
		await expect(primary).toHaveCSS('background-color', 'rgb(13, 106, 187)');
		await expect(primary).toHaveCSS('color', 'rgb(255, 255, 255)');
		await expect(primary).toHaveCSS('border-bottom-width', '4px');
		expect((await primary.boundingBox())?.height).toBe(48);

		// Pressed, the edge thins to the width of the border and the height stays.
		await primary.hover();
		await page.mouse.down();
		await expect(primary).toHaveCSS('border-bottom-width', '2px');
		expect((await primary.boundingBox())?.height).toBe(48);
		await page.mouse.up();

		await expect(disabled).toBeDisabled();
		await expect(disabled).toHaveCSS('border-bottom-width', '2px');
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

test.describe('the components on the style guide', () => {
	test('a dialog takes the focus, closes with Escape and gives the focus back', async ({
		page
	}) => {
		await open(page, 'light');
		const trigger = page.getByRole('button', { name: 'Zerstörerischen Dialog öffnen' });
		await expect(trigger).toBeEnabled();
		await trigger.focus();
		await page.keyboard.press('Enter');

		const dialog = page.getByRole('dialog', { name: 'Einladung widerrufen?' });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
		// The rest of the page is out of reach while it is open.
		await expect(page.getByRole('button', { name: 'Dialog öffnen', exact: true })).toBeVisible();
		await page.keyboard.press('Tab');
		await expect(dialog.getByRole('button', { name: 'Widerrufen' })).toBeFocused();

		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(trigger).toBeFocused();
	});

	test('the table sorts from its header and says so', async ({ page }) => {
		await open(page, 'light');
		const table = page.getByRole('table', { name: 'Eingeladene Personen' }).first();
		const firstCell = () => table.getByRole('rowheader').first();
		await expect(table.getByRole('columnheader', { name: 'Adresse' })).toHaveAttribute(
			'aria-sort',
			'ascending'
		);
		await expect(firstCell()).toHaveText('ada@example.test');

		await table.getByRole('button', { name: 'Adresse' }).click();
		await expect(table.getByRole('columnheader', { name: 'Adresse' })).toHaveAttribute(
			'aria-sort',
			'descending'
		);
		await expect(firstCell()).toHaveText('mia@example.test');
	});

	test('the choices are made from the keyboard', async ({ page }) => {
		await open(page, 'light');
		const game = page.getByRole('radiogroup', { name: 'Spielelemente' }).first();
		await game.getByRole('radio', { name: 'Ruhig' }).focus();
		await page.keyboard.press('ArrowRight');
		await expect(game.getByRole('radio', { name: 'Aus' })).toBeChecked();

		const sound = page.getByRole('switch', { name: 'Ton' }).first();
		await sound.focus();
		await page.keyboard.press('Space');
		await expect(sound).not.toBeChecked();
	});

	test('a table says that it scrolls, only while it does', async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await open(page, 'light');
		await expect(
			page.getByText('Seitlich wischen, um weitere Spalten zu sehen').first()
		).toBeVisible();
		await page.setViewportSize({ width: 1280, height: 900 });
		// The table in its own frame fits; the narrow ones next to each other still scroll.
		await expect(
			page
				.locator('[data-states="table"]')
				.getByText('Seitlich wischen, um weitere Spalten zu sehen')
		).toHaveCount(0);
	});

	test('a notice is announced in the region for its kind, and the next one replaces it', async ({
		page
	}) => {
		await open(page, 'light');
		const samples = page.locator('[data-states="notices"]');
		await expect(samples.getByRole('button', { name: 'Fehler zeigen' })).toBeEnabled();

		await samples.getByRole('button', { name: 'Fehler zeigen' }).click();
		await expect(samples.getByRole('alert')).toHaveText(
			'Der Code stimmt nicht oder ist abgelaufen.'
		);
		await expect(samples.getByRole('status')).toBeEmpty();

		await samples.getByRole('button', { name: 'Erfolg zeigen' }).click();
		await expect(samples.getByRole('status')).toHaveText('Die Einladung ist unterwegs.');
		await expect(samples.getByRole('alert')).toBeEmpty();

		await samples.getByRole('button', { name: 'Ausblenden' }).click();
		await expect(samples.getByRole('status')).toBeEmpty();
	});

	test('the list of a person has its items, and the page has one h1', async ({ page }) => {
		await open(page, 'light');
		const list = page.getByRole('list', { name: 'Deine Geräte' });
		await expect(list.getByRole('listitem')).toHaveCount(2);
		await expect(list).toContainText('Arbeitslaptop');
		// The samples of a page header and of an error are not headings of level 1.
		await expect(page.locator('h1')).toHaveCount(1);
	});

	test('the loading table is announced once and the empty one has a heading', async ({ page }) => {
		await open(page, 'light');
		await expect(page.getByRole('status').filter({ hasText: 'Wird geladen' })).toHaveCount(1);
		await expect(page.getByRole('heading', { level: 4, name: 'Noch nichts da' })).toBeVisible();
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
					// The math fields and the code editors replace a plain input once their code is loaded,
					// and the page is taller or shorter by what they differ; the picture is of the loaded ones.
					await expect(
						page.locator('.host:not([data-ready]), .code .frame:not([data-ready])')
					).toHaveCount(0);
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
