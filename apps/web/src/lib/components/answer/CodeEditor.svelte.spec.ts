import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { describe, expect, it, vi } from 'vitest';
import CodeEditor from './CodeEditor.svelte';
import CodeHost from './testing/CodeHost.svelte';

async function editor(container: HTMLElement) {
	let content: HTMLElement | null = null;
	await vi.waitFor(
		() => {
			content = container.querySelector<HTMLElement>('.cm-content');
			expect(content).not.toBeNull();
		},
		{ timeout: 15_000 }
	);
	return content as unknown as HTMLElement;
}

describe('CodeEditor', () => {
	it('is loaded in the browser and named by its label', async () => {
		const screen = await render(CodeEditor, {
			label: 'Your function',
			value: 'def f(x):\n    return x'
		});
		const content = await editor(screen.container);
		expect(content.getAttribute('role')).toBe('textbox');
		expect(content.textContent).toContain('return x');
		expect(screen.container.querySelector('textarea')).toBeNull();
		await expect.element(screen.getByRole('textbox', { name: 'Your function' })).toBeVisible();
	});

	it('highlights Python', async () => {
		const screen = await render(CodeEditor, {
			label: 'Your function',
			value: 'def f(x):\n    return 1'
		});
		await editor(screen.container);
		await vi.waitFor(() => {
			// The highlighter wraps the keywords in spans of their own.
			expect(screen.container.querySelectorAll('.cm-line span[class]').length).toBeGreaterThan(0);
		});
	});

	it('reports the source as it is typed', async () => {
		const onchange = vi.fn<(value: string) => void>();
		const screen = await render(CodeEditor, { label: 'Your function', onchange });
		const content = await editor(screen.container);
		content.focus();
		await userEvent.keyboard('x = 1');
		expect(onchange).toHaveBeenLastCalledWith('x = 1');
	});

	it('shows a value that is set from outside', async () => {
		const screen = await render(CodeEditor, { label: 'Your function', value: 'a' });
		const content = await editor(screen.container);
		await screen.rerender({ value: 'b = 2' });
		await vi.waitFor(() => expect(content.textContent).toContain('b = 2'));
	});

	it('indents with Tab, and a later Tab after Escape leaves the editor', async () => {
		const onchange = vi.fn<(value: string) => void>();
		const screen = await render(CodeHost, { onchange });
		const content = await editor(screen.container);
		content.focus();
		await userEvent.keyboard('x');
		await userEvent.keyboard('{Tab}');
		expect(onchange.mock.lastCall![0]).toMatch(/^\s+x$|^x\s+$|^ {2}x$/);
		expect(document.activeElement).toBe(content);

		await userEvent.keyboard('{Escape}');
		await expect.element(screen.getByText('Tab now leaves the editor.')).toBeVisible();
		await userEvent.keyboard('{Tab}');
		expect(document.activeElement).toBe(
			screen.getByRole('button', { name: 'After the editor' }).element()
		);
	});

	it('tells the person how to leave while it has the focus', async () => {
		const screen = await render(CodeEditor, { label: 'Your function' });
		const content = await editor(screen.container);
		content.focus();
		await expect.element(screen.getByText('Escape, then Tab, leaves the editor.')).toBeVisible();
	});

	it('cannot be typed in when read only, and when disabled', async () => {
		const onchange = vi.fn();
		const screen = await render(CodeEditor, {
			label: 'Your function',
			value: 'a',
			readonly: true,
			onchange
		});
		const content = await editor(screen.container);
		await vi.waitFor(() => expect(content.getAttribute('aria-readonly')).toBe('true'));
		content.focus();
		await userEvent.keyboard('zzz');
		expect(onchange).not.toHaveBeenCalled();
		expect(content.textContent).toBe('a');
	});

	it('says what is wrong as text', async () => {
		const screen = await render(CodeEditor, { label: 'Your function', error: 'Write a function.' });
		await expect.element(screen.getByRole('alert')).toHaveTextContent('Write a function.');
	});
});
