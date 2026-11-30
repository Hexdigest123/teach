import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import MatrixInput from './MatrixInput.svelte';
import { mathField, write } from './testing/helpers.ts';
import type { MatrixValue } from './types.ts';

describe('MatrixInput', () => {
	it('is a grid of fields, each named by its row and column', async () => {
		const screen = await render(MatrixInput, { legend: 'The matrix A', rows: 2, columns: 3 });
		await mathField(screen.container, 'Row 1, column 1');
		for (const [r, c] of [
			[1, 3],
			[2, 1],
			[2, 3]
		]) {
			await mathField(screen.container, `Row ${r}, column ${c}`);
		}
		await expect.element(screen.getByRole('group', { name: 'The matrix A' })).toBeVisible();
	});

	it('reports every cell, as LaTeX and MathJSON', async () => {
		const onchange = vi.fn<(value: MatrixValue) => void>();
		const screen = await render(MatrixInput, { legend: 'A', rows: 2, columns: 2, onchange });
		write(await mathField(screen.container, 'Row 1, column 2'), '3');
		write(await mathField(screen.container, 'Row 2, column 1'), '\\frac{1}{2}');
		const cells = onchange.mock.lastCall![0].cells;
		expect(cells).toHaveLength(2);
		expect(cells[0]).toEqual([
			{ latex: '', json: null },
			{ latex: '3', json: 3 }
		]);
		expect(cells[1][0]).toEqual({ latex: '\\frac{1}{2}', json: ['Rational', 1, 2] });
	});

	it('adds and removes rows and columns, down to one', async () => {
		const onchange = vi.fn<(value: MatrixValue) => void>();
		const screen = await render(MatrixInput, { legend: 'A', rows: 1, columns: 1, onchange });
		await expect.element(screen.getByRole('button', { name: 'Remove row' })).toBeDisabled();
		await expect.element(screen.getByRole('button', { name: 'Remove column' })).toBeDisabled();
		await screen.getByRole('button', { name: 'Add row' }).click();
		await screen.getByRole('button', { name: 'Add column' }).click();
		let cells = onchange.mock.lastCall![0].cells;
		expect(cells.map((line) => line.length)).toEqual([2, 2]);
		await screen.getByRole('button', { name: 'Remove row' }).click();
		await screen.getByRole('button', { name: 'Remove column' }).click();
		cells = onchange.mock.lastCall![0].cells;
		expect(cells.map((line) => line.length)).toEqual([1]);
	});

	it('is one column as a vector, with no columns to add', async () => {
		const screen = await render(MatrixInput, { legend: 'v', rows: 3, vector: true });
		await mathField(screen.container, 'Row 3, column 1');
		expect(screen.getByRole('button', { name: 'Add column' }).elements()).toHaveLength(0);
		expect(screen.container.querySelectorAll('math-field')).toHaveLength(3);
	});

	it('has no way to change its shape when the task states it', async () => {
		const screen = await render(MatrixInput, { legend: 'A', resizable: false });
		expect(screen.getByRole('button').elements()).toHaveLength(0);
	});

	it('shows what it is given, and is locked when disabled', async () => {
		const screen = await render(MatrixInput, {
			legend: 'A',
			disabled: true,
			value: {
				cells: [
					[
						{ latex: '1', json: 1 },
						{ latex: '2', json: 2 }
					]
				]
			}
		});
		const cell = await mathField(screen.container, 'Row 1, column 2');
		expect(cell.value).toBe('2');
		await vi.waitFor(() => expect(cell.hasAttribute('disabled')).toBe(true));
		expect(screen.getByRole('button', { name: 'Add row' }).elements()).toHaveLength(0);
	});

	it('says what is wrong as text', async () => {
		const screen = await render(MatrixInput, { legend: 'A', error: 'Fill every cell.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Fill every cell.');
	});
});
