import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import StepsInput from './StepsInput.svelte';
import { mathField, write } from './testing/helpers.ts';
import type { StepsValue } from './types.ts';

describe('StepsInput', () => {
	it('starts with one line, with a math field and a note', async () => {
		const screen = await render(StepsInput, { legend: 'Solve it' });
		await mathField(screen.container, 'Step 1');
		await expect.element(screen.getByRole('textbox', { name: 'Note on step 1' })).toBeVisible();
		await expect.element(screen.getByRole('group', { name: 'Solve it' })).toBeVisible();
	});

	it('reports the lines in order, each with its formula and its note', async () => {
		const onchange = vi.fn<(value: StepsValue) => void>();
		const screen = await render(StepsInput, { legend: 'Solve it', onchange });
		write(await mathField(screen.container, 'Step 1'), '2x+4=10');
		await screen.getByRole('textbox', { name: 'Note on step 1' }).fill('start');
		await screen.getByRole('button', { name: 'Add step' }).click();
		write(await mathField(screen.container, 'Step 2'), 'x=3');
		const { steps } = onchange.mock.lastCall![0];
		expect(steps.map((step) => step.math.latex)).toEqual(['2x+4=10', 'x=3']);
		expect(steps[0].note).toBe('start');
		expect(steps[0].math.json).toEqual(['Equal', ['Add', ['Multiply', 2, 'x'], 4], 10]);
		expect(steps[1].math.json).toEqual(['Equal', 'x', 3]);
	});

	it('moves a line up or down, and the line takes its text along', async () => {
		const onchange = vi.fn<(value: StepsValue) => void>();
		const screen = await render(StepsInput, {
			legend: 'Solve it',
			onchange,
			value: {
				steps: [
					{ math: { latex: 'a', json: 'a' }, note: 'first' },
					{ math: { latex: 'b', json: 'b' }, note: 'second' }
				]
			}
		});
		await expect.element(screen.getByRole('button', { name: 'Move step 1 up' })).toBeDisabled();
		await expect.element(screen.getByRole('button', { name: 'Move step 2 down' })).toBeDisabled();
		await screen.getByRole('button', { name: 'Move step 2 up' }).click();
		expect(onchange.mock.lastCall![0].steps.map((step) => step.note)).toEqual(['second', 'first']);
		const first = await mathField(screen.container, 'Step 1');
		await vi.waitFor(() => expect(first.value).toBe('b'));
	});

	it('removes a line, but never the last one', async () => {
		const onchange = vi.fn<(value: StepsValue) => void>();
		const screen = await render(StepsInput, { legend: 'Solve it', initial: 2, onchange });
		await screen.getByRole('button', { name: 'Remove step 1' }).click();
		expect(onchange.mock.lastCall![0].steps).toHaveLength(1);
		await expect.element(screen.getByRole('button', { name: 'Remove step 1' })).toBeDisabled();
	});

	it('has no controls to change the lines when disabled or read only', async () => {
		const screen = await render(StepsInput, { legend: 'Solve it', readonly: true });
		expect(screen.getByRole('button').elements()).toHaveLength(0);
		await expect
			.element(screen.getByRole('textbox', { name: 'Note on step 1' }))
			.toHaveAttribute('readonly');
	});

	it('says what is wrong as text', async () => {
		const screen = await render(StepsInput, { legend: 'Solve it', error: 'Write a step.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Write a step.');
	});
});
