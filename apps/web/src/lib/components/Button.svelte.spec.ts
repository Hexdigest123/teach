import { createRawSnippet } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import Button from './Button.svelte';

const label = (text: string) => createRawSnippet(() => ({ render: () => `<span>${text}</span>` }));

describe('Button', () => {
	it('is a native button that does not submit a form unless it says so', async () => {
		const screen = await render(Button, { children: label('Save') });
		const button = screen.getByRole('button', { name: 'Save' });
		await expect.element(button).toHaveAttribute('type', 'button');
	});

	it('runs what it is given on a click and on Enter', async () => {
		const onclick = vi.fn();
		const screen = await render(Button, { children: label('Save'), onclick });
		const button = screen.getByRole('button', { name: 'Save' });
		await button.click();
		(button.element() as HTMLElement).focus();
		const { userEvent } = await import('vitest/browser');
		await userEvent.keyboard('{Enter}');
		expect(onclick).toHaveBeenCalledTimes(2);
	});

	it('is flat and takes no press while disabled', async () => {
		const onclick = vi.fn();
		const screen = await render(Button, { disabled: true, children: label('Save'), onclick });
		const button = screen.getByRole('button', { name: 'Save' });
		await expect.element(button).toBeDisabled();
		expect(getComputedStyle(button.element()).boxShadow).toBe('none');
	});

	describe('loading', () => {
		it('is busy, shows it with a spinner and takes no second press', async () => {
			const onclick = vi.fn();
			const screen = await render(Button, { loading: true, children: label('Send'), onclick });
			const button = screen.getByRole('button', { name: 'Send' });
			await expect.element(button).toBeDisabled();
			await expect.element(button).toHaveAttribute('aria-busy', 'true');
			expect(screen.container.querySelector('.spin svg')).not.toBeNull();
			expect(onclick).not.toHaveBeenCalled();
		});

		it('is an ordinary button again when the work is done', async () => {
			const screen = await render(Button, { loading: true, children: label('Send') });
			await screen.rerender({ loading: false });
			const button = screen.getByRole('button', { name: 'Send' });
			await expect.element(button).toBeEnabled();
			expect(button.element().hasAttribute('aria-busy')).toBe(false);
			expect(screen.container.querySelector('.spin')).toBeNull();
		});
	});

	describe('as a link', () => {
		it('is a link that looks like a button, and goes where it is told', async () => {
			const screen = await render(Button, { href: '/admin', children: label('Open') });
			const link = screen.getByRole('link', { name: 'Open' });
			await expect.element(link).toHaveAttribute('href', '/admin');
			expect(screen.getByRole('button').elements()).toHaveLength(0);
			expect(getComputedStyle(link.element()).borderTopWidth).toBe('2px');
		});

		it('is a link that cannot be followed while disabled: no address, announced as unavailable', async () => {
			const screen = await render(Button, {
				href: '/admin',
				disabled: true,
				children: label('Open')
			});
			const link = screen.getByRole('link', { name: 'Open' });
			await expect.element(link).toHaveAttribute('aria-disabled', 'true');
			expect(link.element().hasAttribute('href')).toBe(false);
		});
	});

	describe('full width', () => {
		it('takes the whole width of its row', async () => {
			const host = document.createElement('div');
			host.style.width = '400px';
			document.body.append(host);
			const wide = await render(
				Button,
				{ fullWidth: true, children: label('Wide') },
				{ baseElement: host }
			);
			const narrow = await render(Button, { children: label('Narrow') }, { baseElement: host });
			const width = (screen: typeof wide, name: string) =>
				screen.getByRole('button', { name }).element().getBoundingClientRect().width;
			expect(width(wide, 'Wide')).toBeGreaterThanOrEqual(396);
			expect(width(narrow, 'Narrow')).toBeLessThan(200);
			host.remove();
		});
	});

	describe('icons', () => {
		it('puts an icon before the label, hidden from assistive technology', async () => {
			const screen = await render(Button, { icon: 'plus', children: label('Invite') });
			const button = screen.getByRole('button', { name: 'Invite' });
			expect(button.element().querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		});

		it('is an icon alone with the name it is given, as wide as it is high', async () => {
			const screen = await render(Button, { icon: 'close', 'aria-label': 'Close' });
			const button = screen.getByRole('button', { name: 'Close' });
			const box = button.element().getBoundingClientRect();
			expect(box.width).toBe(box.height);
		});

		it('puts an icon after the label', async () => {
			const screen = await render(Button, { iconEnd: 'chevron-down', children: label('More') });
			const button = screen.getByRole('button', { name: 'More' }).element();
			expect(button.lastElementChild?.tagName.toLowerCase()).toBe('svg');
		});
	});

	describe('looks', () => {
		it.each(['primary', 'secondary', 'danger', 'quiet'] as const)(
			'has the variant %s',
			async (variant) => {
				const screen = await render(Button, { variant, children: label(variant) });
				await expect
					.element(screen.getByRole('button', { name: variant }))
					.toHaveAttribute('data-variant', variant);
			}
		);

		// A button stands beside a field in forms, toolbars and table rows: it is exactly as high,
		// its lower edge included, and all of that height can be pressed.
		it('is 48 px high, or 40 px when dense: as high as a field of the same size', async () => {
			const regular = await render(Button, { children: label('Regular') });
			const dense = await render(Button, { size: 'dense', children: label('Dense') });
			const quiet = await render(Button, {
				size: 'dense',
				variant: 'quiet',
				children: label('Quiet')
			});
			const height = (screen: typeof regular, name: string) =>
				screen.getByRole('button', { name }).element().getBoundingClientRect().height;
			expect(height(regular, 'Regular')).toBe(48);
			expect(height(dense, 'Dense')).toBe(40);
			expect(height(quiet, 'Quiet')).toBe(40);
		});

		it('keeps the class it is given next to its own', async () => {
			const screen = await render(Button, { class: 'mt-4', children: label('Save') });
			const button = screen.getByRole('button', { name: 'Save' }).element();
			expect(button.classList.contains('mt-4')).toBe(true);
			expect(button.classList.contains('button')).toBe(true);
		});
	});
});
