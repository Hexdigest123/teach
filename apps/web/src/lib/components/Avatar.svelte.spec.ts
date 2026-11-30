import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Avatar from './Avatar.svelte';

describe('Avatar', () => {
	it('shows the initials of the name, as decoration beside the name', async () => {
		const screen = await render(Avatar, { name: 'Ada Lovelace' });
		await expect.element(screen.getByText('AL')).toBeVisible();
		expect(screen.container.querySelector('.avatar')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('is an image with a name when it has a label', async () => {
		const screen = await render(Avatar, { name: 'Ada Lovelace', label: 'Ada Lovelace' });
		await expect.element(screen.getByRole('img', { name: 'Ada Lovelace' })).toBeVisible();
	});

	it('takes its letter from the address when there is no name', async () => {
		const screen = await render(Avatar, { name: '', email: 'grace@example.org' });
		await expect.element(screen.getByText('G')).toBeVisible();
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
