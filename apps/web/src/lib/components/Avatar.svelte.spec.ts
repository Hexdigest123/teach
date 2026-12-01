import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Avatar from './Avatar.svelte';

describe('Avatar', () => {
	it('shows the initials of the name, as decoration beside the name', async () => {
		const screen = await render(Avatar, { name: 'Ada Lovelace' });
		const letters = screen.container.querySelector('.letters')!;
		expect(getComputedStyle(letters, '::before').content).toBe('"AL"');
		expect(screen.container.querySelector('.avatar')?.getAttribute('aria-hidden')).toBe('true');
	});

	// A picture, not text: a button with the name beside it has the name alone as its label.
	it('draws the initials without writing them into the text of the page', async () => {
		const screen = await render(Avatar, { name: 'Ada Lovelace' });
		expect(screen.container.textContent?.trim()).toBe('');
	});

	it('is an image with a name when it has a label', async () => {
		const screen = await render(Avatar, { name: 'Ada Lovelace', label: 'Ada Lovelace' });
		await expect.element(screen.getByRole('img', { name: 'Ada Lovelace' })).toBeVisible();
	});

	it('takes its letter from the address when there is no name', async () => {
		const screen = await render(Avatar, { name: '', email: 'grace@example.org' });
		const letters = screen.container.querySelector('.letters')!;
		expect(getComputedStyle(letters, '::before').content).toBe('"G"');
	});

	it('shows a silhouette when there is nothing to take letters from', async () => {
		const screen = await render(Avatar, {});
		expect(screen.container.querySelector('svg')).not.toBeNull();
	});

	it.each([
		['sm', 32],
		['md', 36],
		['xl', 80]
	] as const)('is a round disc of the size %s', async (size, pixels) => {
		const screen = await render(Avatar, { name: 'Ada', size });
		const box = screen.container.querySelector('.avatar')!.getBoundingClientRect();
		expect(box.width).toBe(pixels);
		expect(box.height).toBe(pixels);
	});
});
