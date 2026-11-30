import { createRawSnippet } from 'svelte';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Alert from './Alert.svelte';
import alertSource from './Alert.svelte?raw';

const text = (message: string) =>
	createRawSnippet(() => ({ render: () => `<span>${message}</span>` }));

describe('Alert', () => {
	it('announces an error at once: role alert', async () => {
		const screen = await render(Alert, { tone: 'error', children: text('The code is wrong.') });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('The code is wrong.');
		expect(screen.getByRole('status').elements()).toHaveLength(0);
	});

	it.each(['info', 'success', 'warning'] as const)(
		'announces %s politely: role status',
		async (tone) => {
			const screen = await render(Alert, { tone, children: text('Done.') });
			await expect.element(screen.getByRole('status')).toHaveTextContent('Done.');
			expect(screen.getByRole('alert').elements()).toHaveLength(0);
		}
	);

	it('is information by default', async () => {
		const screen = await render(Alert, { children: text('Note.') });
		await expect.element(screen.getByRole('status')).toHaveAttribute('data-tone', 'info');
	});

	it('has no role of its own in a region that is announced already', async () => {
		const screen = await render(Alert, { tone: 'error', live: 'off', children: text('Failed.') });
		expect(screen.getByRole('alert').elements()).toHaveLength(0);
		expect(screen.getByRole('status').elements()).toHaveLength(0);
		await expect.element(screen.getByText('Failed.')).toBeVisible();
	});

	it('shows a title above the message', async () => {
		const screen = await render(Alert, {
			tone: 'warning',
			title: 'Check the address',
			children: text('It looks incomplete.')
		});
		await expect.element(screen.getByText('Check the address')).toBeVisible();
		expect(screen.getByRole('status').element().textContent).toContain('It looks incomplete.');
	});

	it('draws a shape for each kind, hidden from assistive technology', async () => {
		const shapes = new Set<string>();
		for (const tone of ['info', 'success', 'warning', 'error'] as const) {
			const screen = await render(Alert, { tone, children: text('x') });
			const svg = screen.container.querySelector('svg')!;
			expect(svg.getAttribute('aria-hidden')).toBe('true');
			shapes.add(svg.innerHTML);
		}
		// Four kinds, four drawings: the kind is not told by colour alone.
		expect(shapes.size).toBe(4);
	});

	it('belongs to neither layer: it names no colour of a verdict or of the game', () => {
		expect(alertSource).not.toMatch(/--(correct|incorrect|inconclusive|streak|xp|mastered)\b/);
	});

	it('keeps a long word inside its box', async () => {
		const screen = await render(Alert, {
			tone: 'error',
			children: text('shots' + 'x'.repeat(200) + '@example.test')
		});
		const alert = screen.getByRole('alert').element();
		expect(alert.scrollWidth).toBeLessThanOrEqual(alert.clientWidth);
	});
});
