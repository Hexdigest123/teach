import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import MenuHost from './testing/MenuHost.svelte';

const button = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('button', { name: /^Language/ });

describe('Menu', () => {
	it('is a button that names the menu and the choice, and the menu is not there until it is opened', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn() });
		await expect.element(button(screen)).toHaveAccessibleName('Language: Deutsch');
		await expect.element(button(screen)).toHaveAttribute('aria-haspopup', 'menu');
		await expect.element(button(screen)).toHaveAttribute('aria-expanded', 'false');
		expect(screen.container.querySelector('[role="menu"]')?.matches(':popover-open')).toBe(false);
	});

	it('is enabled when the page is interactive', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn() });
		await expect.element(button(screen)).toBeEnabled();
	});

	it('opens on a click with the chosen item marked and focused', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn() });
		await button(screen).click();
		await expect.element(button(screen)).toHaveAttribute('aria-expanded', 'true');
		await expect.element(screen.getByRole('menu', { name: 'Language' })).toBeVisible();
		const chosen = screen.getByRole('menuitemradio', { name: 'Deutsch' });
		await expect.element(chosen).toHaveAttribute('aria-checked', 'true');
		expect(document.activeElement).toBe(chosen.element());
	});

	it('picks an item with a click, tells the screen, closes and gives the focus back', async () => {
		const onpick = vi.fn();
		const screen = await render(MenuHost, { onpick });
		await button(screen).click();
		await screen.getByRole('menuitemradio', { name: 'English' }).click();
		expect(onpick).toHaveBeenCalledExactlyOnceWith('en');
		await expect.element(button(screen)).toHaveAttribute('aria-expanded', 'false');
		expect(document.activeElement).toBe(button(screen).element());
	});

	it('is driven from the keyboard: open with the arrow, move, wrap, pick with Enter', async () => {
		const onpick = vi.fn();
		const screen = await render(MenuHost, { onpick });
		(button(screen).element() as HTMLElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(screen.getByRole('menuitemradio', { name: 'Deutsch' })).toHaveFocus();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(screen.getByRole('menuitemradio', { name: 'English' })).toHaveFocus();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(screen.getByRole('menuitemradio', { name: 'Deutsch' })).toHaveFocus();
		await userEvent.keyboard('{End}');
		await expect.element(screen.getByRole('menuitemradio', { name: 'English' })).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		expect(onpick).toHaveBeenCalledExactlyOnceWith('en');
		expect(document.activeElement).toBe(button(screen).element());
	});

	it('jumps to an item by typing its first letters', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn() });
		await button(screen).click();
		await userEvent.keyboard('en');
		await expect.element(screen.getByRole('menuitemradio', { name: 'English' })).toHaveFocus();
	});

	it('closes with Escape, without choosing, and gives the focus back', async () => {
		const onpick = vi.fn();
		const screen = await render(MenuHost, { onpick });
		await button(screen).click();
		await userEvent.keyboard('{Escape}');
		await expect.element(button(screen)).toHaveAttribute('aria-expanded', 'false');
		expect(onpick).not.toHaveBeenCalled();
		expect(document.activeElement).toBe(button(screen).element());
	});

	it('closes on a click outside', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn() });
		await button(screen).click();
		await userEvent.click(document.body);
		await expect.element(button(screen)).toHaveAttribute('aria-expanded', 'false');
	});

	it('has links among its items, each with its icon drawn', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn(), links: true });
		await button(screen).click();
		const link = screen.getByRole('menuitem', { name: 'Profile' });
		await expect.element(link).toHaveAttribute('href', '/settings/profile');
		expect(link.element().querySelector('svg')).not.toBeNull();
	});

	it('stays inside the viewport', async () => {
		const screen = await render(MenuHost, { onpick: vi.fn(), edge: 'right' });
		await button(screen).click();
		const rect = screen.getByRole('menu').element().getBoundingClientRect();
		expect(rect.left).toBeGreaterThanOrEqual(0);
		expect(rect.right).toBeLessThanOrEqual(document.documentElement.clientWidth);
	});
});
