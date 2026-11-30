import { render } from 'vitest-browser-svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Notices from './Notices.svelte';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('Notices', () => {
	it('stands on the page before there is anything to say: one status and one alert, both empty', async () => {
		const screen = await render(Notices, { notice: null });
		expect(screen.getByRole('status').elements()).toHaveLength(1);
		expect(screen.getByRole('alert').elements()).toHaveLength(1);
		expect(screen.getByRole('status').element().textContent?.trim()).toBe('');
		expect(screen.getByRole('alert').element().textContent?.trim()).toBe('');
		expect(screen.container.querySelectorAll('.alert')).toHaveLength(0);
	});

	it('says an error in the alert, and nothing in the status', async () => {
		const screen = await render(Notices, {
			notice: { tone: 'error', text: 'The code is wrong.' }
		});
		await expect.element(screen.getByRole('alert')).toHaveTextContent('The code is wrong.');
		expect(screen.getByRole('status').element().textContent?.trim()).toBe('');
	});

	it.each(['info', 'success', 'warning'] as const)(
		'says %s in the status, and nothing in the alert',
		async (tone) => {
			const screen = await render(Notices, { notice: { tone, text: 'Saved.' } });
			await expect.element(screen.getByRole('status')).toHaveTextContent('Saved.');
			expect(screen.getByRole('alert').element().textContent?.trim()).toBe('');
		}
	);

	it('has one role per region and none on the alert inside, so that nothing is read twice', async () => {
		const screen = await render(Notices, { notice: { tone: 'error', text: 'Failed.' } });
		const inner = screen.container.querySelector('.alert')!;
		expect(inner.getAttribute('role')).toBeNull();
		expect(screen.getByRole('alert').elements()).toHaveLength(1);
	});

	it('moves a message from one region to the other when its kind changes, and takes it away', async () => {
		const screen = await render(Notices, { notice: { tone: 'error', text: 'First.' } });
		await screen.rerender({ notice: { tone: 'info', text: 'Second.' } });
		await expect.element(screen.getByRole('status')).toHaveTextContent('Second.');
		expect(screen.getByRole('alert').element().textContent?.trim()).toBe('');
		await screen.rerender({ notice: null });
		expect(screen.container.querySelectorAll('.alert')).toHaveLength(0);
	});

	it('draws the kind as an icon, a different one for each', async () => {
		const shapes = new Set<string>();
		for (const tone of ['info', 'success', 'warning', 'error'] as const) {
			const screen = await render(Notices, { notice: { tone, text: 'x' } });
			shapes.add(screen.container.querySelector('svg')!.innerHTML);
		}
		expect(shapes.size).toBe(4);
	});

	it('passes its class to the message, so that nothing is reserved while there is none', async () => {
		const empty = await render(Notices, { notice: null, class: 'mt-4' });
		expect(empty.container.querySelector('.notices')!.getBoundingClientRect().height).toBe(0);
		const full = await render(Notices, { notice: { tone: 'info', text: 'x' }, class: 'mt-4' });
		expect(full.container.querySelector('.alert')!.classList.contains('mt-4')).toBe(true);
	});

	describe('focus', () => {
		it('is not a stop of the tab key, and can take the focus from a script', async () => {
			const screen = await render(Notices, {
				notice: { tone: 'info', text: 'Done.' },
				focusable: true
			});
			const box = screen.container.querySelector<HTMLElement>('.notices')!;
			expect(box.getAttribute('tabindex')).toBe('-1');
			(screen.component as { focus: () => void }).focus();
			expect(document.activeElement).toBe(box);
		});

		it('is not focusable unless it is asked to be', async () => {
			const screen = await render(Notices, { notice: { tone: 'info', text: 'Done.' } });
			expect(screen.container.querySelector('.notices')!.hasAttribute('tabindex')).toBe(false);
			(screen.component as { focus: () => void }).focus();
			expect(document.activeElement).not.toBe(screen.container.querySelector('.notices'));
		});
	});

	describe('reveal', () => {
		it('scrolls a new message into view, and not before there is one', async () => {
			const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
			const screen = await render(Notices, { notice: null, reveal: true });
			expect(scroll).not.toHaveBeenCalled();
			await screen.rerender({ notice: { tone: 'success', text: 'Saved.' } });
			await vi.waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
			expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
		});

		it('leaves the scroll position alone unless it is asked to reveal', async () => {
			const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
			await render(Notices, { notice: { tone: 'success', text: 'Saved.' } });
			expect(scroll).not.toHaveBeenCalled();
		});
	});
});
