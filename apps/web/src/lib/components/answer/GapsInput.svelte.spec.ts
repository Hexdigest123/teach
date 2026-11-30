import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import GapsInput from './GapsInput.svelte';
import type { GapPart } from './types.ts';

const parts: GapPart[] = [
	{ kind: 'text', text: 'The determinant is ' },
	{ kind: 'gap', id: 'g1' },
	{ kind: 'text', text: ' and the rank is ' },
	{ kind: 'gap', id: 'g2', options: ['full', 'zero'] }
];

describe('GapsInput', () => {
	it('shows the text with a field in every gap, each named by its place', async () => {
		const screen = await render(GapsInput, { legend: 'Fill in', parts });
		await expect.element(screen.getByRole('textbox', { name: 'Gap 1 of 2' })).toBeVisible();
		await expect.element(screen.getByRole('combobox', { name: 'Gap 2 of 2' })).toBeVisible();
		await expect.element(screen.getByText('The determinant is')).toBeVisible();
	});

	it('reports what is in each gap by its id', async () => {
		const onchange = vi.fn();
		const screen = await render(GapsInput, { legend: 'Fill in', parts, onchange });
		await screen.getByRole('textbox', { name: 'Gap 1 of 2' }).fill('-2');
		expect(onchange).toHaveBeenLastCalledWith({ g1: '-2' });
		await screen.getByRole('combobox', { name: 'Gap 2 of 2' }).click();
		await screen.getByRole('option', { name: 'zero' }).click();
		expect(onchange).toHaveBeenLastCalledWith({ g1: '-2', g2: 'zero' });
	});

	it('moves from gap to gap with Tab', async () => {
		const screen = await render(GapsInput, { legend: 'Fill in', parts });
		(screen.getByRole('textbox', { name: 'Gap 1 of 2' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Tab}');
		expect(document.activeElement?.getAttribute('aria-label')).toBe('Gap 2 of 2');
	});

	it('shows what it is given', async () => {
		const screen = await render(GapsInput, {
			legend: 'Fill in',
			parts,
			value: { g1: '7', g2: 'full' }
		});
		await expect.element(screen.getByRole('textbox', { name: 'Gap 1 of 2' })).toHaveValue('7');
		await expect
			.element(screen.getByRole('combobox', { name: 'Gap 2 of 2' }))
			.toHaveTextContent('full');
	});

	it('cannot be changed when disabled', async () => {
		const screen = await render(GapsInput, { legend: 'Off', parts, disabled: true });
		await expect.element(screen.getByRole('textbox', { name: 'Gap 1 of 2' })).toBeDisabled();
		await expect.element(screen.getByRole('combobox', { name: 'Gap 2 of 2' })).toBeDisabled();
	});

	it('keeps what is typed when read only', async () => {
		const screen = await render(GapsInput, { legend: 'Ro', parts, readonly: true });
		await expect
			.element(screen.getByRole('textbox', { name: 'Gap 1 of 2' }))
			.toHaveAttribute('readonly');
	});

	it('says what is wrong as text, and marks the gaps', async () => {
		const screen = await render(GapsInput, { legend: 'Fill in', parts, error: 'Fill every gap.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Fill every gap.');
		await expect
			.element(screen.getByRole('textbox', { name: 'Gap 1 of 2' }))
			.toHaveAttribute('aria-invalid', 'true');
	});
});
