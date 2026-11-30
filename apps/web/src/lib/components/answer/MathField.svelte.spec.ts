import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import MathField from './MathField.svelte';
import { mathField, write } from './testing/helpers.ts';
import type { MathValue } from './types.ts';

describe('MathField', () => {
	it('is the editor, named by its label', async () => {
		const screen = await render(MathField, { label: 'Value of the integral' });
		const field = await mathField(screen.container, 'Value of the integral');
		expect(field.tagName.toLowerCase()).toBe('math-field');
		expect(screen.container.querySelector('input.ui-control')).toBeNull();
	});

	it('reports the LaTeX and the MathJSON of what is written', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(MathField, { label: 'Value', onchange });
		const field = await mathField(screen.container, 'Value');
		write(field, '\\frac{1}{2}');
		expect(onchange).toHaveBeenLastCalledWith({
			latex: '\\frac{1}{2}',
			json: ['Rational', 1, 2]
		});
		write(field, 'x^2+1');
		expect(onchange.mock.lastCall?.[0].json).toEqual(['Add', ['Power', 'x', 2], 1]);
	});

	it('has no MathJSON for a formula that does not parse, and keeps the LaTeX', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(MathField, { label: 'Value', onchange });
		const field = await mathField(screen.container, 'Value');
		write(field, 'x+');
		expect(onchange.mock.lastCall?.[0]).toEqual({ latex: 'x+', json: null });
		write(field, '');
		expect(onchange.mock.lastCall?.[0]).toEqual({ latex: '', json: null });
	});

	it('reports what the editor itself inserts, as the keys of the math keyboard do', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(MathField, { label: 'Value', onchange });
		const field = await mathField(screen.container, 'Value');
		(field as unknown as { executeCommand: (command: unknown) => void }).executeCommand([
			'insert',
			'42'
		]);
		await vi.waitFor(() => expect(onchange.mock.lastCall?.[0]).toEqual({ latex: '42', json: 42 }));
	});

	it('takes keys from the keyboard, once the editor has the focus', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(MathField, { label: 'Value', onchange });
		const field = await mathField(screen.container, 'Value');
		field.focus();
		// The editor moves the focus to its own input a moment after it is asked to.
		await vi.waitFor(() => expect(field.shadowRoot?.activeElement).not.toBeNull());
		await userEvent.keyboard('42');
		await vi.waitFor(() => expect(onchange.mock.lastCall?.[0]).toEqual({ latex: '42', json: 42 }));
	});

	it('shows a value that is set from outside', async () => {
		const screen = await render(MathField, { label: 'Value', value: { latex: 'x+1', json: null } });
		const field = await mathField(screen.container, 'Value');
		expect(field.value).toBe('x+1');
		await screen.rerender({ value: { latex: 'y', json: null } });
		await vi.waitFor(() => expect(field.value).toBe('y'));
	});

	it('is disabled and read only when told to be', async () => {
		const off = await render(MathField, { label: 'Off', disabled: true });
		const field = await mathField(off.container, 'Off');
		await vi.waitFor(() => expect(field.hasAttribute('disabled')).toBe(true));
	});

	it('is read only when told to be', async () => {
		const screen = await render(MathField, { label: 'Ro', readonly: true });
		const field = await mathField(screen.container, 'Ro');
		await vi.waitFor(() => expect(field.hasAttribute('read-only')).toBe(true));
	});

	it('says what is wrong as text, and marks the field invalid', async () => {
		const screen = await render(MathField, { label: 'Value', error: 'Enter a value.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Enter a value.');
		const field = await mathField(screen.container, 'Value');
		await vi.waitFor(() => expect(field.getAttribute('aria-invalid')).toBe('true'));
	});
});
