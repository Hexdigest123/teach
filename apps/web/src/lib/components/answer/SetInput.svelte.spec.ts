import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import SetInput from './SetInput.svelte';
import { mathField, write } from './testing/helpers.ts';
import type { MathValue } from './types.ts';

describe('SetInput', () => {
	it('reports a set as MathJSON', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(SetInput, { label: 'Eigenvalues', onchange });
		write(await mathField(screen.container, 'Eigenvalues'), '\\lbrace1,2,3\\rbrace');
		expect(onchange.mock.lastCall![0].json).toEqual(['Set', 1, 2, 3]);
	});

	it('reports an interval with its closure', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(SetInput, { label: 'Range', onchange });
		write(await mathField(screen.container, 'Range'), '\\left[0,1\\right)');
		expect(onchange.mock.lastCall![0].json).toEqual(['Interval', 0, ['Open', 1]]);
	});

	it('puts a template at the caret when its button is pressed', async () => {
		const onchange = vi.fn<(value: MathValue) => void>();
		const screen = await render(SetInput, { label: 'Eigenvalues', onchange });
		const field = await mathField(screen.container, 'Eigenvalues');
		await screen.getByRole('button', { name: 'Set braces' }).click();
		expect(field.value).toContain('lbrace');
		expect(field.value).toContain('rbrace');
	});

	it('offers the templates that fit the kind', async () => {
		const sets = await render(SetInput, { label: 'Set', kind: 'set' });
		expect(sets.getByRole('button').elements()).toHaveLength(1);
		await sets.unmount();
		const intervals = await render(SetInput, { label: 'Interval', kind: 'interval' });
		expect(intervals.getByRole('button').elements()).toHaveLength(4);
	});

	it('has no templates while disabled or read only', async () => {
		const screen = await render(SetInput, { label: 'Set', disabled: true });
		expect(screen.getByRole('button').elements()).toHaveLength(0);
	});

	it('says what is wrong as text', async () => {
		const screen = await render(SetInput, { label: 'Set', error: 'Write a set.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Write a set.');
	});
});
