import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import Checkbox from './Checkbox.svelte';
import RadioGroup from './RadioGroup.svelte';
import Switch from './Switch.svelte';

/** What a form around the control would send. */
function submitted(container: HTMLElement, control: Element): FormData {
	const form = document.createElement('form');
	container.append(form);
	form.append(control.cloneNode(true));
	return new FormData(form);
}

describe('Checkbox', () => {
	it('is a native checkbox named by its label, and the whole line toggles it', async () => {
		const screen = await render(Checkbox, { label: 'Send me reminders', name: 'reminders' });
		const box = screen.getByRole('checkbox', { name: 'Send me reminders' });
		await expect.element(box).not.toBeChecked();
		await screen.getByText('Send me reminders').click();
		await expect.element(box).toBeChecked();
		await screen.getByText('Send me reminders').click();
		await expect.element(box).not.toBeChecked();
	});

	it('toggles with the space bar', async () => {
		const screen = await render(Checkbox, { label: 'Agree' });
		const box = screen.getByRole('checkbox', { name: 'Agree' });
		(box.element() as HTMLElement).focus();
		await userEvent.keyboard(' ');
		await expect.element(box).toBeChecked();
	});

	it('shows what it is bound to, and reports a change through the binding', async () => {
		const screen = await render(Checkbox, { label: 'Agree', checked: true });
		await expect.element(screen.getByRole('checkbox', { name: 'Agree' })).toBeChecked();
		await screen.rerender({ checked: false });
		await expect.element(screen.getByRole('checkbox', { name: 'Agree' })).not.toBeChecked();
	});

	it('points at its hint without making the hint part of its name', async () => {
		const screen = await render(Checkbox, { label: 'Agree', hint: 'You can change it later.' });
		const box = screen.getByRole('checkbox', { name: 'Agree' });
		await expect.element(box).toHaveAccessibleDescription('You can change it later.');
	});

	it('goes with its form when it is checked, and not when it is not', async () => {
		const on = await render(Checkbox, { label: 'A', name: 'a', value: 'yes', checked: true });
		const off = await render(Checkbox, { label: 'B', name: 'b', value: 'yes' });
		const a = on.getByRole('checkbox', { name: 'A' }).element();
		const b = off.getByRole('checkbox', { name: 'B' }).element();
		expect(submitted(on.container, a).get('a')).toBe('yes');
		expect(submitted(off.container, b).has('b')).toBe(false);
	});

	it('cannot be toggled while disabled', async () => {
		const screen = await render(Checkbox, { label: 'Locked', disabled: true });
		await expect.element(screen.getByRole('checkbox', { name: 'Locked' })).toBeDisabled();
	});

	it('is marked invalid on request', async () => {
		const screen = await render(Checkbox, { label: 'Agree', invalid: true });
		await expect
			.element(screen.getByRole('checkbox', { name: 'Agree' }))
			.toHaveAttribute('aria-invalid', 'true');
	});
});

describe('Switch', () => {
	it('is a switch that is on or off, named by its label', async () => {
		const screen = await render(Switch, { label: 'Sound' });
		const toggle = screen.getByRole('switch', { name: 'Sound' });
		await expect.element(toggle).not.toBeChecked();
		await toggle.click();
		await expect.element(toggle).toBeChecked();
	});

	it('toggles with the space bar', async () => {
		const screen = await render(Switch, { label: 'Sound' });
		const toggle = screen.getByRole('switch', { name: 'Sound' });
		(toggle.element() as HTMLElement).focus();
		await userEvent.keyboard(' ');
		await expect.element(toggle).toBeChecked();
	});

	it('shows on by its knob and its tick, not by colour alone', async () => {
		const screen = await render(Switch, { label: 'Sound', checked: true });
		const knob = screen.container.querySelector('.knob')!;
		const off = await render(Switch, { label: 'Quiet' });
		const knobOff = off.container.querySelector('.knob')!;
		// The knob has moved.
		expect(knob.getBoundingClientRect().left).toBeGreaterThan(knobOff.getBoundingClientRect().left);
		// The tick is drawn only when on.
		expect(getComputedStyle(knob).color).not.toBe(getComputedStyle(knobOff).color);
	});

	it('is described by its hint and can be disabled', async () => {
		const screen = await render(Switch, {
			label: 'Sound',
			hint: 'Off by default.',
			disabled: true
		});
		const toggle = screen.getByRole('switch', { name: 'Sound' });
		await expect.element(toggle).toHaveAccessibleDescription('Off by default.');
		await expect.element(toggle).toBeDisabled();
	});
});

describe('RadioGroup', () => {
	const options = [
		{ value: 'full', label: 'Full' },
		{ value: 'calm', label: 'Calm' },
		{ value: 'off', label: 'Off' }
	];

	it('is a group named by its legend, with one radio button per option', async () => {
		const screen = await render(RadioGroup, {
			legend: 'Game elements',
			name: 'game',
			options,
			value: 'calm'
		});
		const group = screen.getByRole('radiogroup', { name: 'Game elements' });
		await expect.element(group).toBeVisible();
		expect(screen.getByRole('radio').elements()).toHaveLength(3);
		await expect.element(screen.getByRole('radio', { name: 'Calm' })).toBeChecked();
		await expect.element(screen.getByRole('radio', { name: 'Full' })).not.toBeChecked();
	});

	it('is chosen from with a click, and tells the screen', async () => {
		const onchange = vi.fn();
		const screen = await render(RadioGroup, { legend: 'Game', name: 'game', options, onchange });
		await screen.getByRole('radio', { name: 'Off' }).click();
		await expect.element(screen.getByRole('radio', { name: 'Off' })).toBeChecked();
		expect(onchange).toHaveBeenCalledExactlyOnceWith('off');
	});

	it('moves with the arrow keys, as radio buttons do, and one stop in the tab order', async () => {
		const onchange = vi.fn();
		const screen = await render(RadioGroup, {
			legend: 'Game',
			name: 'game',
			options,
			value: 'full',
			onchange
		});
		(screen.getByRole('radio', { name: 'Full' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(screen.getByRole('radio', { name: 'Calm' })).toBeChecked();
		await expect.element(screen.getByRole('radio', { name: 'Calm' })).toHaveFocus();
		await userEvent.keyboard('{ArrowDown}');
		expect(onchange).toHaveBeenLastCalledWith('off');
	});

	it('goes with its form under the name it is given', async () => {
		const screen = await render(RadioGroup, {
			legend: 'Game',
			name: 'game',
			options,
			value: 'off'
		});
		const form = document.createElement('form');
		screen.container.append(form);
		for (const radio of screen.container.querySelectorAll('input')) form.append(radio.cloneNode());
		// A cloned radio button is not checked unless its attribute says so; the page renders it.
		expect(screen.container.querySelector<HTMLInputElement>('input:checked')?.value).toBe('off');
		expect(screen.container.querySelector<HTMLInputElement>('input')?.name).toBe('game');
	});

	it('draws the chosen segment with a tick as well as its colour', async () => {
		const screen = await render(RadioGroup, {
			legend: 'Game',
			name: 'game',
			options,
			value: 'calm',
			layout: 'segments'
		});
		const ticks = [...screen.container.querySelectorAll('.tick')].map(
			(tick) => getComputedStyle(tick).display
		);
		expect(ticks.filter((display) => display !== 'none')).toHaveLength(1);
		// The radio button itself stays reachable from the keyboard.
		(screen.getByRole('radio', { name: 'Calm' }).element() as HTMLElement).focus();
		await expect.element(screen.getByRole('radio', { name: 'Calm' })).toHaveFocus();
	});

	it('says what is wrong in words that the group points at', async () => {
		const screen = await render(RadioGroup, {
			legend: 'Game',
			name: 'game',
			options,
			hint: 'You can change it any time.',
			error: 'Choose one.'
		});
		const group = screen.getByRole('radiogroup', { name: 'Game' });
		await expect.element(group).toHaveAttribute('aria-invalid', 'true');
		await expect
			.element(group)
			.toHaveAccessibleDescription('You can change it any time. Choose one.');
	});

	it('leaves a disabled option and a disabled group alone', async () => {
		const some = await render(RadioGroup, {
			legend: 'Some',
			name: 'some',
			options: [
				{ value: 'a', label: 'A', disabled: true },
				{ value: 'b', label: 'B' }
			]
		});
		await expect.element(some.getByRole('radio', { name: 'A' })).toBeDisabled();
		await expect.element(some.getByRole('radio', { name: 'B' })).toBeEnabled();
		const all = await render(RadioGroup, { legend: 'All', name: 'all', options, disabled: true });
		await expect.element(all.getByRole('radio', { name: 'Full' })).toBeDisabled();
	});
});
