import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import OrderingInput from './OrderingInput.svelte';

const items = [
	{ id: 'one', label: 'First' },
	{ id: 'two', label: 'Second' },
	{ id: 'three', label: 'Third' }
];

const labels = (container: HTMLElement) =>
	[...container.querySelectorAll('li .label')].map((node) => node.textContent);

describe('OrderingInput', () => {
	it('lists the items in the order they come in, as an ordered list', async () => {
		const screen = await render(OrderingInput, { legend: 'Order them', items });
		expect(labels(screen.container)).toEqual(['First', 'Second', 'Third']);
		expect(screen.getByRole('list').elements()).toHaveLength(1);
	});

	it('moves an item down with its button and reports the ids in order', async () => {
		const onchange = vi.fn();
		const screen = await render(OrderingInput, { legend: 'Order them', items, onchange });
		await screen.getByRole('button', { name: 'Move down: First' }).click();
		expect(onchange).toHaveBeenLastCalledWith(['two', 'one', 'three']);
		expect(labels(screen.container)).toEqual(['Second', 'First', 'Third']);
	});

	it('cannot move the first item up or the last item down', async () => {
		const screen = await render(OrderingInput, { legend: 'Order them', items });
		await expect.element(screen.getByRole('button', { name: 'Move up: First' })).toBeDisabled();
		await expect.element(screen.getByRole('button', { name: 'Move down: Third' })).toBeDisabled();
	});

	it('is used with the keyboard alone: the focus stays on the item that moved', async () => {
		const onchange = vi.fn();
		const screen = await render(OrderingInput, { legend: 'Order them', items, onchange });
		(screen.getByRole('button', { name: 'Move down: First' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Enter}');
		await vi.waitFor(() => {
			expect(document.activeElement?.getAttribute('aria-label')).toBe('Move down: First');
		});
		await userEvent.keyboard('{Enter}');
		expect(onchange).toHaveBeenLastCalledWith(['two', 'three', 'one']);
	});

	it('moves with Alt and the arrow keys', async () => {
		const onchange = vi.fn();
		const screen = await render(OrderingInput, { legend: 'Order them', items, onchange });
		(screen.getByRole('button', { name: 'Move down: Second' }).element() as HTMLElement).focus();
		await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}');
		expect(onchange).toHaveBeenLastCalledWith(['one', 'three', 'two']);
	});

	it('announces the new place', async () => {
		const screen = await render(OrderingInput, { legend: 'Order them', items });
		await screen.getByRole('button', { name: 'Move up: Third' }).click();
		await expect.element(screen.getByRole('status')).toHaveTextContent('Third: position 2 of 3');
	});

	it('starts from the order it is given', async () => {
		const screen = await render(OrderingInput, {
			legend: 'Order them',
			items,
			value: ['three', 'one']
		});
		expect(labels(screen.container)).toEqual(['Third', 'First', 'Second']);
	});

	it('does not move when disabled', async () => {
		const screen = await render(OrderingInput, { legend: 'Off', items, disabled: true });
		await expect.element(screen.getByRole('button', { name: 'Move down: First' })).toBeDisabled();
	});

	it('does not move when read only', async () => {
		const onchange = vi.fn();
		const screen = await render(OrderingInput, { legend: 'Ro', items, readonly: true, onchange });
		await expect.element(screen.getByRole('button', { name: 'Move down: First' })).toBeDisabled();
		expect(onchange).not.toHaveBeenCalled();
	});

	it('says what is wrong as text', async () => {
		const screen = await render(OrderingInput, {
			legend: 'Order',
			items,
			error: 'Check the order.'
		});
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Check the order.');
	});
});
