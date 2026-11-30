import { render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { brandName } from '#lib/brand.ts';
import Logo from './Logo.svelte';

afterEach(() => {
	delete document.documentElement.dataset.theme;
});

describe('Logo', () => {
	it('the lockup shows the mark and the name, and says the name once', async () => {
		const screen = await render(Logo, { variant: 'lockup' });
		await expect.element(screen.getByText(brandName)).toBeVisible();
		expect(screen.container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(screen.getByRole('img').elements()).toHaveLength(0);
	});

	it('the wordmark is the name and no drawing', async () => {
		const screen = await render(Logo, { variant: 'wordmark' });
		await expect.element(screen.getByText(brandName)).toBeVisible();
		expect(screen.container.querySelector('svg')).toBeNull();
	});

	it('the mark alone is an image with the name of the product, or the one it is given', async () => {
		const plain = await render(Logo, { variant: 'mark' });
		await expect.element(plain.getByRole('img', { name: brandName })).toBeVisible();
		const named = await render(Logo, { variant: 'mark', label: 'Startseite' });
		await expect.element(named.getByRole('img', { name: 'Startseite' })).toBeVisible();
	});

	it.each(['sm', 'md', 'lg'] as const)('draws the mark at the token size %s', async (size) => {
		const screen = await render(Logo, { variant: 'mark', size });
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		const token = getComputedStyle(document.documentElement).getPropertyValue(
			`--logo-size-${size}`
		);
		const box = screen.container.querySelector('svg')!.getBoundingClientRect();
		expect(box.width).toBeCloseTo(parseFloat(token) * rem, 1);
		expect(box.height).toBeCloseTo(parseFloat(token) * rem, 1);
	});

	it('takes its colours from the theme: the tile differs between light and dark', async () => {
		const tileFill = async (theme: 'light' | 'dark') => {
			document.documentElement.dataset.theme = theme;
			const screen = await render(Logo, { variant: 'mark' });
			return getComputedStyle(screen.container.querySelector('.tile')!).fill;
		};
		const light = await tileFill('light');
		const dark = await tileFill('dark');
		expect(light).not.toBe(dark);
		expect(light).toMatch(/^(rgb|color)/);
		expect(dark).toMatch(/^(rgb|color)/);
	});
});
