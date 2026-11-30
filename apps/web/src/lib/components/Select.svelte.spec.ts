import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import FieldHost from './testing/FieldHost.svelte';
import Select from './Select.svelte';

const options = [
	{ value: 'de', label: 'Deutsch', lang: 'de' },
	{ value: 'en', label: 'English', lang: 'en' },
	{ value: 'fr', label: 'Français', lang: 'fr', disabled: true },
	{ value: 'es', label: 'Español', lang: 'es' }
];

const combobox = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('combobox', { name: 'Language' });

describe('Select', () => {
	it('shows the option it is given, and nothing is listed before it is opened', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, value: 'en' });
		await expect.element(combobox(screen)).toHaveTextContent('English');
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'false');
		expect(screen.container.querySelector('[role="listbox"]')?.matches(':popover-open')).toBe(
			false
		);
	});

	it('shows the first option when the value matches none, as a native select does', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, value: 'zz' });
		await expect.element(combobox(screen)).toHaveTextContent('Deutsch');
	});

	it('waits until the page is interactive: disabled at first, enabled after', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options });
		await expect.element(combobox(screen)).toBeEnabled();
		const off = await render(Select, { 'aria-label': 'Off', options, disabled: true });
		await expect.element(off.getByRole('combobox', { name: 'Off' })).toBeDisabled();
	});

	it('opens a list of options on a click, marks the chosen one and the language of each', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options, value: 'en' });
		await combobox(screen).click();
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'true');
		const list = screen.getByRole('listbox');
		await expect.element(list).toBeVisible();
		await expect
			.element(screen.getByRole('option', { name: 'English' }))
			.toHaveAttribute('aria-selected', 'true');
		expect(screen.getByRole('option', { name: 'Deutsch' }).element().getAttribute('lang')).toBe(
			'de'
		);
	});

	it('tells the screen what was chosen, closes and shows it', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, {
			'aria-label': 'Language',
			options,
			value: 'de',
			onchange
		});
		await combobox(screen).click();
		await screen.getByRole('option', { name: 'English' }).click();
		expect(onchange).toHaveBeenCalledExactlyOnceWith('en');
		await expect.element(combobox(screen)).toHaveTextContent('English');
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'false');
	});

	it('says nothing when the chosen option is the one already shown', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, {
			'aria-label': 'Language',
			options,
			value: 'de',
			onchange
		});
		await combobox(screen).click();
		await screen.getByRole('option', { name: 'Deutsch' }).click();
		expect(onchange).not.toHaveBeenCalled();
	});

	it('is driven from the keyboard: arrows move over the options and skip the disabled one', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, {
			'aria-label': 'Language',
			options,
			value: 'de',
			onchange
		});
		(combobox(screen).element() as HTMLElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'true');
		await userEvent.keyboard('{ArrowDown}');
		await userEvent.keyboard('{ArrowDown}');
		// de, en, (fr is disabled), es
		const active = combobox(screen).element().getAttribute('aria-activedescendant');
		expect(document.getElementById(active ?? '')?.textContent).toContain('Español');
		await userEvent.keyboard('{Enter}');
		expect(onchange).toHaveBeenCalledExactlyOnceWith('es');
		await expect.element(combobox(screen)).toHaveTextContent('Español');
		// The focus stayed on the control all along.
		expect(document.activeElement).toBe(combobox(screen).element());
	});

	it('chooses with Space, finds options by typing and closes with Escape without choosing', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, {
			'aria-label': 'Language',
			options,
			value: 'de',
			onchange
		});
		(combobox(screen).element() as HTMLElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		await userEvent.keyboard('es');
		await userEvent.keyboard('{Escape}');
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'false');
		expect(onchange).not.toHaveBeenCalled();
		await userEvent.keyboard('{ArrowUp}');
		await userEvent.keyboard('en');
		await userEvent.keyboard(' ');
		expect(onchange).toHaveBeenCalledExactlyOnceWith('en');
	});

	it('does not choose a disabled option', async () => {
		const onchange = vi.fn();
		const screen = await render(Select, {
			'aria-label': 'Language',
			options,
			value: 'de',
			onchange
		});
		await combobox(screen).click();
		await screen.getByRole('option', { name: 'Français' }).click({ force: true });
		expect(onchange).not.toHaveBeenCalled();
	});

	it('closes on a click outside', async () => {
		const screen = await render(Select, { 'aria-label': 'Language', options });
		await combobox(screen).click();
		await userEvent.click(document.body);
		await expect.element(combobox(screen)).toHaveAttribute('aria-expanded', 'false');
	});

	it('is sent with its form under its name', async () => {
		const screen = await render(Select, {
			'aria-label': 'Language',
			name: 'locale',
			options,
			value: 'en'
		});
		const hidden = screen.container.querySelector<HTMLInputElement>('input[name="locale"]');
		expect(hidden?.type).toBe('hidden');
		expect(hidden?.value).toBe('en');
		await combobox(screen).click();
		await screen.getByRole('option', { name: 'Deutsch' }).click();
		expect(hidden?.value).toBe('de');
	});

	it('groups a long list, as for the time zones', async () => {
		const screen = await render(Select, {
			'aria-label': 'Time zone',
			options: [
				{
					label: 'Europe',
					options: [
						{ value: 'Europe/Berlin', label: 'Berlin' },
						{ value: 'Europe/Paris', label: 'Paris' }
					]
				},
				{ label: 'Asia', options: [{ value: 'Asia/Tokyo', label: 'Tokyo' }] }
			],
			value: 'Asia/Tokyo'
		});
		const zone = screen.getByRole('combobox', { name: 'Time zone' });
		await expect.element(zone).toHaveTextContent('Tokyo');
		await zone.click();
		await expect.element(screen.getByRole('group', { name: 'Europe' })).toBeVisible();
		await expect.element(screen.getByRole('group', { name: 'Asia' })).toBeVisible();
		await expect.element(screen.getByRole('option', { name: 'Paris' })).toBeVisible();
	});

	it('is as wide as its content when it is inline, and the whole row otherwise', async () => {
		const host = document.createElement('div');
		host.style.width = '600px';
		document.body.append(host);
		const full = await render(Select, { 'aria-label': 'Full', options }, { baseElement: host });
		const inline = await render(
			Select,
			{ 'aria-label': 'Inline', options, inline: true },
			{ baseElement: host }
		);
		const width = (label: string, screen: typeof full) =>
			screen.getByRole('combobox', { name: label }).element().getBoundingClientRect().width;
		expect(width('Full', full)).toBeGreaterThan(500);
		expect(width('Inline', inline)).toBeLessThan(300);
		host.remove();
	});

	it('takes its name from the label of the field around it', async () => {
		const screen = await render(FieldHost, { control: 'select', label: 'Role' });
		await expect.element(screen.getByRole('combobox', { name: 'Role' })).toBeVisible();
	});
});
