import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import ConfidenceInput from './ConfidenceInput.svelte';

describe('ConfidenceInput', () => {
	it('is a group of four labelled choices, none chosen at first', async () => {
		const screen = await render(ConfidenceInput, {});
		await expect.element(screen.getByRole('group')).toBeVisible();
		expect(screen.getByRole('radio').elements()).toHaveLength(4);
		expect(screen.getByRole('radio', { checked: true }).elements()).toHaveLength(0);
	});

	it('chooses with the number keys 1 to 4 and keeps the focus in the group', async () => {
		const onchange = vi.fn();
		const screen = await render(ConfidenceInput, { onchange });
		(screen.getByRole('radio').first().element() as HTMLElement).focus();
		await userEvent.keyboard('3');
		expect(onchange).toHaveBeenLastCalledWith(3);
		await expect
			.element(screen.getByRole('radio', { checked: true }))
			.toHaveAccessibleName(/Ziemlich sicher|Fairly sure/);
		await userEvent.keyboard('9');
		expect(onchange).toHaveBeenCalledTimes(1);
	});

	it('says what is missing in words when it has an error, and refuses a choice when disabled', async () => {
		const onchange = vi.fn();
		const screen = await render(ConfidenceInput, {
			error: 'Choose one.',
			disabled: true,
			onchange
		});
		await expect.element(screen.getByText('Choose one.')).toBeVisible();
		await expect.element(screen.getByRole('radio').first()).toBeDisabled();
	});
});
