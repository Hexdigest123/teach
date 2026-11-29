import { expect, test, type Page } from '@playwright/test';

async function open(page: Page) {
	await page.goto('/styleguide');
	return page.locator('.rendered-content');
}

test('Markdown with formulas is rendered in German', async ({ page }) => {
	const content = await open(page);
	await expect(content).toHaveAttribute('lang', 'de');
	await expect(content.getByRole('heading', { name: 'Eigenwerte einer Matrix' })).toBeVisible();
	await expect(content.getByText('Charakteristisches Polynom aufstellen.')).toBeVisible();

	// Two display formulas, each with MathML for assistive technology.
	await expect(content.locator('.katex-display')).toHaveCount(2);
	await expect(content.locator('.katex-display math[display="block"]')).toHaveCount(2);
	await expect(content.locator('.katex-error')).toHaveCount(0);
	await expect(content.locator('table td .katex')).toHaveCount(4);
});

test.describe('in English', () => {
	test.use({ locale: 'en-GB' });

	test('Markdown with formulas is rendered in English', async ({ page }) => {
		const content = await open(page);
		await expect(content).toHaveAttribute('lang', 'en');
		await expect(content.getByRole('heading', { name: 'Eigenvalues of a matrix' })).toBeVisible();
		await expect(content.locator('.katex-display')).toHaveCount(2);
		await expect(content.locator('.katex-error')).toHaveCount(0);
	});
});

test('formulas are set in the fonts that come with KaTeX', async ({ page }) => {
	await open(page);
	const loaded = await page.evaluate(async () => {
		await document.fonts.ready;
		return document.fonts.check('16px KaTeX_Main') && document.fonts.check('16px KaTeX_Math');
	});
	expect(loaded).toBe(true);
});

test('inline code and quotations carry no added marks', async ({ page }) => {
	const content = await open(page);
	const before = (selector: string) =>
		content
			.locator(selector)
			.first()
			.evaluate((element) => getComputedStyle(element, '::before').content);

	expect(await before('p > code')).toBe('none');
	expect(await before('blockquote p')).toBe('none');
	await expect(content.locator('blockquote')).toHaveCSS('font-style', 'normal');
});

test('headings of the content sit below those of the page', async ({ page }) => {
	await open(page);
	await expect(page.locator('h1')).toHaveCount(1);
	await expect(page.locator('.rendered-content h1, .rendered-content h2')).toHaveCount(0);
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 360, height: 740 } });

	test('the page does not scroll sideways', async ({ page }) => {
		await open(page);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow).toBe(0);
	});
});
