import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import ChoiceInput from './ChoiceInput.svelte';

const options = [
	{ id: 'a', label: '21' },
	{ id: 'b', label: '23', hint: 'Only divisible by itself and one.' },
	{ id: 'c', label: '27', disabled: true }
];

describe('ChoiceInput', () => {
	it('is a group named by its legend, with one radio button per option', async () => {
		const screen = await render(ChoiceInput, { legend: 'Which is prime?', options });
		await expect.element(screen.getByRole('group', { name: 'Which is prime?' })).toBeVisible();
		expect(screen.getByRole('radio').elements()).toHaveLength(3);
		await expect.element(screen.getByRole('radio', { name: /23/ })).toHaveAccessibleName(/23/);
	});

	it('reports the id of the chosen option, and only that one', async () => {
		const onchange = vi.fn();
		const screen = await render(ChoiceInput, { legend: 'Which is prime?', options, onchange });
		await screen.getByRole('radio', { name: '21' }).click();
		expect(onchange).toHaveBeenLastCalledWith(['a']);
		await screen.getByRole('radio', { name: /23/ }).click();
		expect(onchange).toHaveBeenLastCalledWith(['b']);
		await expect.element(screen.getByRole('radio', { name: /23/ })).toBeChecked();
		await expect.element(screen.getByRole('radio', { name: '21' })).not.toBeChecked();
	});

	it('moves through the options with the arrow keys', async () => {
		const onchange = vi.fn();
		const screen = await render(ChoiceInput, { legend: 'Which is prime?', options, onchange });
		(screen.getByRole('radio', { name: '21' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{ArrowDown}');
		expect(onchange).toHaveBeenLastCalledWith(['b']);
	});

	it('holds several ids when it is multiple, and takes one away again', async () => {
		const onchange = vi.fn();
		const screen = await render(ChoiceInput, {
			legend: 'Which are invertible?',
			options,
			mode: 'multiple',
			onchange
		});
		const first = screen.getByRole('checkbox', { name: '21' });
		(first.element() as HTMLElement).focus();
		await userEvent.keyboard(' ');
		expect(onchange).toHaveBeenLastCalledWith(['a']);
		await screen.getByRole('checkbox', { name: /23/ }).click();
		expect(onchange).toHaveBeenLastCalledWith(['a', 'b']);
		await screen.getByRole('checkbox', { name: '21' }).click();
		expect(onchange).toHaveBeenLastCalledWith(['b']);
	});

	it('shows what it is given', async () => {
		const screen = await render(ChoiceInput, { legend: 'Which?', options, value: ['b'] });
		await expect.element(screen.getByRole('radio', { name: /23/ })).toBeChecked();
	});

	it('cannot be changed when disabled', async () => {
		const onchange = vi.fn();
		const screen = await render(ChoiceInput, { legend: 'Off', options, disabled: true, onchange });
		await expect.element(screen.getByRole('radio', { name: '21' })).toBeDisabled();
	});

	it('keeps its value when read only', async () => {
		const onchange = vi.fn();
		const screen = await render(ChoiceInput, {
			legend: 'Read only',
			options,
			value: ['a'],
			readonly: true,
			onchange
		});
		await screen.getByRole('radio', { name: /23/ }).click();
		expect(onchange).not.toHaveBeenCalled();
		await expect.element(screen.getByRole('radio', { name: '21' })).toBeChecked();
	});

	it('does not offer a disabled option', async () => {
		const screen = await render(ChoiceInput, { legend: 'Which?', options });
		await expect.element(screen.getByRole('radio', { name: '27' })).toBeDisabled();
	});

	it('says what is wrong, as text, and points the group at it', async () => {
		const screen = await render(ChoiceInput, {
			legend: 'Which?',
			options,
			error: 'Choose one.'
		});
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Choose one.');
		await expect
			.element(screen.getByRole('group', { name: 'Which?' }))
			.toHaveAccessibleDescription('Choose one.');
	});
});
